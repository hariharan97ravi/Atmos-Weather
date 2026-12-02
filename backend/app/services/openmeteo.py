"""Open-Meteo HTTP client.

Query strings hold coordinates and search text, so nothing here may log or
re-raise a URL.
"""

import logging
from typing import Any, Protocol

import httpx

from app.schemas.weather import Units

FORECAST_URL = "https://api.open-meteo.com/v1/forecast"
AIR_QUALITY_URL = "https://air-quality-api.open-meteo.com/v1/air-quality"
SEARCH_URL = "https://geocoding-api.open-meteo.com/v1/search"
TIMEOUT_S = 5.0
FORECAST_DAYS = 10

CURRENT_FIELDS = (
    "temperature_2m",
    "apparent_temperature",
    "relative_humidity_2m",
    "is_day",
    "weather_code",
    "wind_speed_10m",
    "wind_gusts_10m",
    "wind_direction_10m",
    "surface_pressure",
    "precipitation",
)
HOURLY_FIELDS = (
    "temperature_2m",
    "weather_code",
    "precipitation_probability",
    "is_day",
    "visibility",
    "dew_point_2m",
    "uv_index",
)
DAILY_FIELDS = (
    "weather_code",
    "temperature_2m_max",
    "temperature_2m_min",
    "sunrise",
    "sunset",
    "uv_index_max",
    "precipitation_sum",
    "precipitation_probability_max",
)
AIR_QUALITY_FIELDS = ("us_aqi", "pm2_5", "pm10")

# httpx logs every request URL at INFO.
logging.getLogger("httpx").setLevel(logging.WARNING)


class UpstreamError(Exception):
    """Open-Meteo did not return a usable response.

    `outage` is true when it could not be reached, or answered 429 or 5xx. A bad
    request or payload is not one, as a caller might be able to provoke it.
    """

    def __init__(self, message: str, outage: bool = False) -> None:
        super().__init__(message)
        self.outage = outage


class CallBudget(Protocol):
    def record(self, cost: float = 1.0) -> None: ...


def _call_cost(params: dict[str, str | int | float]) -> float:
    """How many calls the provider is likely to count this request as."""
    # Conservative estimate: https://open-meteo.com/en/pricing says more than 10
    # variables or more than 2 weeks count extra but gives no formula. 7 days
    # here overestimates.
    n_variables = sum(
        len(str(params[key]).split(","))
        for key in ("current", "hourly", "daily")
        if key in params
    )
    days = float(params.get("forecast_days", 7))
    return max(1.0, n_variables / 10) * max(1.0, days / 7)


class OpenMeteoClient:
    def __init__(
        self,
        http: httpx.AsyncClient,
        budget: CallBudget,
        search_budget: CallBudget | None = None,
        forecast_url: str | None = None,
        air_quality_url: str | None = None,
        search_url: str | None = None,
    ) -> None:
        self._http = http
        self._budget = budget
        self._search_budget = search_budget
        # Overrides exist for local load tests; config refuses them in production.
        self._forecast_url = forecast_url or FORECAST_URL
        self._air_quality_url = air_quality_url or AIR_QUALITY_URL
        self._search_url = search_url or SEARCH_URL

    async def forecast(self, lat: float, lon: float, units: Units) -> dict[str, Any]:
        params: dict[str, str | int | float] = {
            "latitude": lat,
            "longitude": lon,
            "current": ",".join(CURRENT_FIELDS),
            "hourly": ",".join(HOURLY_FIELDS),
            "daily": ",".join(DAILY_FIELDS),
            "forecast_days": FORECAST_DAYS,
            "timezone": "auto",
            # Local ISO times are ambiguous around DST changes.
            "timeformat": "unixtime",
        }
        if units == Units.imperial:
            params |= {
                "temperature_unit": "fahrenheit",
                "wind_speed_unit": "mph",
                "precipitation_unit": "inch",
            }
        return await self._get("forecast", self._forecast_url, params)

    async def air_quality(self, lat: float, lon: float) -> dict[str, Any]:
        params: dict[str, str | int | float] = {
            "latitude": lat,
            "longitude": lon,
            "current": ",".join(AIR_QUALITY_FIELDS),
        }
        return await self._get("air quality", self._air_quality_url, params)

    async def search(self, q: str) -> dict[str, Any]:
        params: dict[str, str | int | float] = {"name": q, "count": 10}
        if self._search_budget is not None:
            self._search_budget.record(_call_cost(params))
        return await self._get("search", self._search_url, params)

    async def _get(
        self, what: str, url: str, params: dict[str, str | int | float]
    ) -> dict[str, Any]:
        # Recorded before sending: failed attempts count too.
        self._budget.record(_call_cost(params))
        # `from None` drops the httpx exception, whose message contains the URL.
        try:
            response = await self._http.get(url, params=params, timeout=TIMEOUT_S)
            if not response.is_success:
                status = response.status_code
                raise UpstreamError(
                    f"{what}: HTTP {status}", outage=status == 429 or status >= 500
                )
            data = response.json()
        except httpx.HTTPError as error:
            raise UpstreamError(
                f"{what}: {type(error).__name__}",
                outage=isinstance(error, httpx.TransportError),
            ) from None
        except (ValueError, RecursionError):  # RecursionError: deeply nested
            raise UpstreamError(f"{what}: invalid JSON") from None
        if not isinstance(data, dict):
            raise UpstreamError(f"{what}: unexpected JSON")
        return data
