"""Turns raw Open-Meteo payloads into response models.

Missing, null or malformed upstream values become None. Forecast payloads must be
requested with `timeformat=unixtime`.
"""

import math
from datetime import UTC, date, datetime, timedelta, timezone, tzinfo
from typing import Any
from zoneinfo import ZoneInfo

from app.schemas.weather import (
    AirQualityResponse,
    Condition,
    CurrentWeather,
    DayPoint,
    HourPoint,
    PlaceResult,
    WeatherResponse,
)
from app.services.openmeteo import CURRENT_FIELDS, HOURLY_FIELDS, UpstreamError

HOURS = 24
DAYS = 10
HOUR_S = 3600
DAY_S = 86400
EPOCH = datetime(1970, 1, 1)
EXTREME_HEAT_C = 40.0
WINDY_KMH = 40.0
KMH_PER_MPH = 1.609344
# 24-hour guideline levels in ug/m3, used to compare the two pollutants
PM2_5_THRESHOLD = 15.0
PM10_THRESHOLD = 45.0

_WMO: dict[Condition, tuple[int, ...]] = {
    Condition.clear: (0, 1),
    Condition.partly_cloudy: (2,),
    Condition.cloudy: (3,),
    Condition.fog: (45, 48),
    Condition.drizzle: (51, 53, 55, 56, 57),
    Condition.rain: (61, 63, 66, 80, 81),
    Condition.heavy_rain: (65, 67, 82),
    Condition.snow: (71, 73, 75, 77, 85, 86),
    Condition.thunderstorm: (95, 96, 97, 98, 99),
}
_CONDITIONS = {code: condition for condition, codes in _WMO.items() for code in codes}


def wmo_to_condition(
    code: int | None, temp_c: float | None, wind_kmh: float | None
) -> Condition:
    """Map a WMO weather code; unknown or missing codes are cloudy."""
    if code is None:
        return Condition.cloudy
    if 0 <= code <= 3:
        if temp_c is not None and temp_c >= EXTREME_HEAT_C:
            return Condition.extreme_heat
        if wind_kmh is not None and wind_kmh >= WINDY_KMH:
            return Condition.wind
    return _CONDITIONS.get(code, Condition.cloudy)


def _dict(value: object) -> dict[str, Any]:
    return value if isinstance(value, dict) else {}


def _list(value: object) -> list[Any]:
    return value if isinstance(value, list) else []


def _num(value: object) -> float | None:
    if isinstance(value, bool) or not isinstance(value, int | float):
        return None
    try:
        number = float(value)
    except OverflowError:
        return None
    return number if math.isfinite(number) else None


def _flag(value: object) -> bool | None:
    number = _num(value)
    return None if number is None else bool(number)


def _text(value: object) -> str | None:
    if not isinstance(value, str) or not value:
        return None
    try:
        value.encode()  # a lone surrogate would break JSON serialization later
    except UnicodeEncodeError:
        return None
    return value


def _celsius(value: float | None, unit: object) -> float | None:
    if value is None or unit != "°F":
        return value
    return (value - 32) * 5 / 9


def _kmh(value: float | None, unit: object) -> float | None:
    # Open-Meteo labels miles per hour "mp/h".
    if value is None or unit != "mp/h":
        return value
    return value * KMH_PER_MPH


def _condition(
    code: object,
    temp: float | None,
    temp_unit: object,
    wind: float | None = None,
    wind_unit: object = None,
) -> Condition:
    number = _num(code)
    return wmo_to_condition(
        None if number is None else int(number),
        _celsius(temp, temp_unit),
        _kmh(wind, wind_unit),
    )


class _Series:
    """The parallel arrays of an `hourly` or `daily` block, looked up by key."""

    def __init__(self, block: object, keys: list[Any]) -> None:
        self._block = _dict(block)
        self._index = {key: i for i, key in enumerate(keys) if key is not None}

    def get(self, name: str, key: object) -> Any:
        i = self._index.get(key)
        values = _list(self._block.get(name))
        return values[i] if i is not None and i < len(values) else None


def _zone(name: object) -> ZoneInfo | None:
    if isinstance(name, str):
        try:
            return ZoneInfo(name)
        except (KeyError, ValueError, OSError):
            pass
    return None


def _local_time(value: object, zone: tzinfo) -> datetime | None:
    stamp = _num(value)
    if stamp is None:
        return None
    try:
        local = datetime.fromtimestamp(stamp, zone)
    except (OverflowError, OSError, ValueError):
        return None
    offset = local.utcoffset()
    assert offset is not None
    # A fixed offset per value: arithmetic and comparison between two datetimes
    # sharing a ZoneInfo ignore the offset change at DST.
    return local.replace(tzinfo=timezone(offset))


def _local_date(value: object, offset_s: int) -> date | None:
    stamp = _num(value)
    if stamp is None:
        return None
    try:
        return (EPOCH + timedelta(seconds=stamp + offset_s)).date()
    except OverflowError:
        return None


def normalize_forecast(raw: dict[str, Any], now: datetime) -> WeatherResponse:
    """`now` must be timezone-aware.

    Raises UpstreamError if there is no current or hourly data at all, so that
    an empty payload never replaces cached data.
    """
    if now.utcoffset() is None:
        raise ValueError("now must be timezone-aware")
    named_zone = _zone(raw.get("timezone"))
    offset = _num(raw.get("utc_offset_seconds"))
    # Python only accepts offsets under 24 hours.
    if offset is not None and abs(offset) < DAY_S:
        offset_s = int(offset)
    else:
        local_now = now.astimezone(named_zone or UTC)
        offset_s = int((local_now.utcoffset() or timedelta()).total_seconds())
    zone: tzinfo = named_zone or timezone(timedelta(seconds=offset_s))
    zone_name = named_zone.key if named_zone else "UTC"
    now_s = int(now.timestamp())

    # Upstream uses one offset for the whole payload, even across a DST change:
    # hourly times are consecutive real hours aligned to it, and each daily time
    # is midnight at that offset.
    first_hour = now_s - (now_s + offset_s) % HOUR_S
    hourly_block = _dict(raw.get("hourly"))
    hourly = _Series(hourly_block, [_num(t) for t in _list(hourly_block.get("time"))])
    hourly_temp_unit = _dict(raw.get("hourly_units")).get("temperature_2m")
    stamps = range(first_hour, first_hour + HOURS * HOUR_S, HOUR_S)
    values = _dict(raw.get("current"))
    if not any(_num(values.get(name)) is not None for name in CURRENT_FIELDS) and (
        not any(
            _num(hourly.get(name, stamp)) is not None
            for name in HOURLY_FIELDS
            for stamp in stamps
        )
    ):
        raise UpstreamError("forecast: no usable data")

    hours: list[HourPoint] = []
    for stamp in stamps:
        time = _local_time(stamp, zone)
        assert time is not None
        temp = _num(hourly.get("temperature_2m", stamp))
        hours.append(
            HourPoint(
                time=time,
                temp=temp,
                condition=_condition(
                    hourly.get("weather_code", stamp), temp, hourly_temp_unit
                ),
                is_day=_flag(hourly.get("is_day", stamp)),
                precip_probability=_num(hourly.get("precipitation_probability", stamp)),
            )
        )

    daily_block = _dict(raw.get("daily"))
    daily = _Series(
        daily_block,
        [_local_date(t, offset_s) for t in _list(daily_block.get("time"))],
    )
    daily_temp_unit = _dict(raw.get("daily_units")).get("temperature_2m_max")
    today = (now.astimezone(UTC) + timedelta(seconds=offset_s)).date()

    days: list[DayPoint] = []
    for day in (today + timedelta(days=i) for i in range(DAYS)):
        temp_max = _num(daily.get("temperature_2m_max", day))
        rise = _num(daily.get("sunrise", day))
        fall = _num(daily.get("sunset", day))
        # Polar night and midnight sun come back as a 0 h or 24 h placeholder.
        if rise is not None and fall is not None and not 0 < fall - rise < DAY_S:
            rise = fall = None
        days.append(
            DayPoint(
                date=day,
                temp_max=temp_max,
                temp_min=_num(daily.get("temperature_2m_min", day)),
                condition=_condition(
                    daily.get("weather_code", day), temp_max, daily_temp_unit
                ),
                precip_probability=_num(
                    daily.get("precipitation_probability_max", day)
                ),
                precip_sum=_num(daily.get("precipitation_sum", day)),
                uv_index_max=_num(daily.get("uv_index_max", day)),
                sunrise=_local_time(rise, zone),
                sunset=_local_time(fall, zone),
            )
        )

    units = _dict(raw.get("current_units"))
    temp = _num(values.get("temperature_2m"))
    wind_speed = _num(values.get("wind_speed_10m"))
    current = CurrentWeather(
        temp=temp,
        feels_like=_num(values.get("apparent_temperature")),
        condition=_condition(
            values.get("weather_code"),
            temp,
            units.get("temperature_2m"),
            wind_speed,
            units.get("wind_speed_10m"),
        ),
        is_day=_flag(values.get("is_day")),
        humidity=_num(values.get("relative_humidity_2m")),
        dew_point=_num(hourly.get("dew_point_2m", first_hour)),
        wind_speed=wind_speed,
        wind_gust=_num(values.get("wind_gusts_10m")),
        wind_dir=_num(values.get("wind_direction_10m")),
        pressure=_num(values.get("surface_pressure")),
        visibility=_num(hourly.get("visibility", first_hour)),
        uv_index=_num(hourly.get("uv_index", first_hour)),
        precip=_num(values.get("precipitation")),
    )

    return WeatherResponse(
        current=current,
        hourly=hours,
        daily=days,
        sunrise=days[0].sunrise,
        sunset=days[0].sunset,
        timezone=zone_name,
        fetched_at=now,
    )


def normalize_air_quality(raw: dict[str, Any]) -> AirQualityResponse:
    values = _dict(raw.get("current"))
    aqi = _num(values.get("us_aqi"))
    pm2_5 = _num(values.get("pm2_5"))
    pm10 = _num(values.get("pm10"))
    ratios: list[tuple[str, float]] = []
    if pm2_5 is not None:
        ratios.append(("pm2_5", pm2_5 / PM2_5_THRESHOLD))
    if pm10 is not None:
        ratios.append(("pm10", pm10 / PM10_THRESHOLD))
    return AirQualityResponse(
        aqi=None if aqi is None else round(aqi),
        pm2_5=pm2_5,
        pm10=pm10,
        main_pollutant=max(ratios, key=lambda r: r[1])[0] if ratios else None,
    )


def normalize_places(raw: dict[str, Any]) -> list[PlaceResult]:
    places: list[PlaceResult] = []
    # Upstream omits "results" when nothing matches.
    for item in map(_dict, _list(raw.get("results"))):
        name = _text(item.get("name"))
        lat = _num(item.get("latitude"))
        lon = _num(item.get("longitude"))
        if name is None or lat is None or lon is None:
            continue
        places.append(
            PlaceResult(
                name=name,
                admin=_text(item.get("admin1")),
                country=_text(item.get("country")),
                lat=lat,
                lon=lon,
            )
        )
    return places
