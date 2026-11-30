import logging
from collections.abc import AsyncIterator

import httpx
import pytest
import respx

from app.limits.budget import UpstreamBudget
from app.schemas.weather import Units
from app.services.openmeteo import OpenMeteoClient, UpstreamError

FORECAST = "https://api.open-meteo.com/v1/forecast"
AIR = "https://air-quality-api.open-meteo.com/v1/air-quality"
SEARCH = "https://geocoding-api.open-meteo.com/v1/search"


class FakeBudget:
    def __init__(self) -> None:
        self.costs: list[float] = []

    def record(self, cost: float = 1.0) -> None:
        self.costs.append(cost)


@pytest.fixture
def budget() -> FakeBudget:
    return FakeBudget()


@pytest.fixture
async def client(budget: FakeBudget) -> AsyncIterator[OpenMeteoClient]:
    async with httpx.AsyncClient() as http:
        yield OpenMeteoClient(http, budget)


@respx.mock
async def test_forecast_request_and_weighted_cost(
    client: OpenMeteoClient, budget: FakeBudget
) -> None:
    route = respx.get(url__startswith=FORECAST).respond(json={"ok": 1})
    assert await client.forecast(13.1, 80.3, Units.metric) == {"ok": 1}
    params = route.calls.last.request.url.params
    assert (params["latitude"], params["longitude"]) == ("13.1", "80.3")
    assert params["forecast_days"] == "10"
    assert params["timezone"] == "auto"
    assert params["timeformat"] == "unixtime"
    assert params["current"].split(",") == [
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
    ]
    assert params["hourly"].split(",") == [
        "temperature_2m",
        "weather_code",
        "precipitation_probability",
        "is_day",
        "visibility",
        "dew_point_2m",
        "uv_index",
    ]
    assert params["daily"].split(",") == [
        "weather_code",
        "temperature_2m_max",
        "temperature_2m_min",
        "sunrise",
        "sunset",
        "uv_index_max",
        "precipitation_sum",
        "precipitation_probability_max",
    ]
    for name in ("temperature_unit", "wind_speed_unit", "precipitation_unit"):
        assert name not in params
    n_variables = sum(len(params[k].split(",")) for k in ("current", "hourly", "daily"))
    assert budget.costs == [pytest.approx(n_variables / 10 * 10 / 7)]
    assert budget.costs[0] > 1
    assert route.calls.last.request.extensions["timeout"]["read"] == 5.0


@respx.mock
async def test_imperial_units_are_sent(client: OpenMeteoClient) -> None:
    route = respx.get(url__startswith=FORECAST).respond(json={})
    await client.forecast(1.0, 2.0, Units.imperial)
    params = route.calls.last.request.url.params
    assert params["temperature_unit"] == "fahrenheit"
    assert params["wind_speed_unit"] == "mph"
    assert params["precipitation_unit"] == "inch"


@respx.mock
async def test_air_quality_and_search_cost_one(
    client: OpenMeteoClient, budget: FakeBudget
) -> None:
    air = respx.get(url__startswith=AIR).respond(json={"a": 1})
    search = respx.get(url__startswith=SEARCH).respond(json={"s": 1})
    assert await client.air_quality(13.1, 80.3) == {"a": 1}
    assert await client.search("Chennai & co") == {"s": 1}
    assert air.calls.last.request.url.params["current"] == "us_aqi,pm2_5,pm10"
    assert search.calls.last.request.url.params["name"] == "Chennai & co"
    assert search.calls.last.request.url.params["count"] == "10"
    assert budget.costs == [1.0, 1.0]


@pytest.mark.parametrize(
    "outcome",
    [
        httpx.Response(500, text="boom"),
        httpx.Response(429),
        httpx.Response(302, headers={"location": "https://example.com"}),
        httpx.Response(200, text="not json"),
        httpx.Response(200, json=[1, 2]),
        pytest.param(httpx.Response(200, text="[" * 200_000), id="deep-json"),
        httpx.ReadTimeout("timed out"),
        httpx.ConnectError("no route"),
    ],
)
@respx.mock
async def test_failures_raise_upstream_error_without_url_and_count(
    outcome: httpx.Response | Exception,
    client: OpenMeteoClient,
    budget: FakeBudget,
) -> None:
    route = respx.get(url__startswith=FORECAST)
    if isinstance(outcome, Exception):
        route.mock(side_effect=outcome)
    else:
        route.mock(return_value=outcome)
    with pytest.raises(UpstreamError) as caught:
        await client.forecast(13.0827, 80.2707, Units.metric)
    error = caught.value
    for secret in ("13.0827", "80.2707", "open-meteo.com", "latitude"):
        assert secret not in str(error)
    # a chained httpx error would put the URL back into logged tracebacks
    assert error.__cause__ is None
    assert error.__context__ is None or error.__suppress_context__
    assert route.call_count == 1
    assert len(budget.costs) == 1


@respx.mock
async def test_no_coordinates_or_urls_are_logged(
    client: OpenMeteoClient, caplog: pytest.LogCaptureFixture
) -> None:
    respx.get(url__startswith=FORECAST).respond(json={})
    caplog.set_level(logging.INFO)
    await client.forecast(13.0827, 80.2707, Units.metric)
    assert "13.0827" not in caplog.text
    assert "open-meteo.com" not in caplog.text


@respx.mock
async def test_works_with_real_budget() -> None:
    respx.get(url__startswith=FORECAST).respond(json={})
    budget = UpstreamBudget(limit=4, soft_ratio=1.0)
    async with httpx.AsyncClient() as http:
        client = OpenMeteoClient(http, budget)
        await client.forecast(1.0, 2.0, Units.metric)
        assert budget.allow()  # 3.57 of 4
        await client.forecast(1.0, 2.0, Units.metric)
    assert not budget.allow()
