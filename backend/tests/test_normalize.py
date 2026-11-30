import json
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from typing import Any

import pytest

from app.schemas.weather import Condition, Units, WeatherResponse
from app.services.normalize import (
    _local_date,
    normalize_air_quality,
    normalize_forecast,
    normalize_places,
    wmo_to_condition,
)
from app.services.openmeteo import UpstreamError

FIXTURES = Path(__file__).parent / "fixtures"
# 08:50 UTC is 14:20 in Asia/Kolkata
NOW = datetime(2026, 12, 1, 8, 50, tzinfo=UTC)
HUGE = 10**400


def load(name: str) -> dict[str, Any]:
    data: dict[str, Any] = json.loads(
        (FIXTURES / f"{name}.json").read_text(encoding="utf-8")
    )
    return data


@pytest.mark.parametrize(
    ("codes", "expected"),
    [
        ((0, 1), Condition.clear),
        ((2,), Condition.partly_cloudy),
        ((3,), Condition.cloudy),
        ((45, 48), Condition.fog),
        ((51, 53, 55, 56, 57), Condition.drizzle),
        ((61, 63, 66, 80, 81), Condition.rain),
        ((65, 67, 82), Condition.heavy_rain),
        ((71, 73, 75, 77, 85, 86), Condition.snow),
        ((95, 96, 97, 99), Condition.thunderstorm),
        ((4, 100, -1, None), Condition.cloudy),
    ],
)
def test_wmo_codes_map_to_conditions(
    codes: tuple[int | None, ...], expected: Condition
) -> None:
    for code in codes:
        assert wmo_to_condition(code, 20.0, 5.0) == expected, code
        assert wmo_to_condition(code, None, None) == expected, code


def test_extreme_heat_overrides_clear() -> None:
    assert wmo_to_condition(0, 40.0, 0.0) == Condition.extreme_heat
    assert wmo_to_condition(0, 39.9, 0.0) == Condition.clear


def test_wind_and_heat_override_only_codes_0_to_3() -> None:
    for code in (0, 1, 2, 3):
        assert wmo_to_condition(code, 20.0, 40.0) == Condition.wind
        assert wmo_to_condition(code, 45.0, 60.0) == Condition.extreme_heat
    assert wmo_to_condition(0, 20.0, 39.9) == Condition.clear
    assert wmo_to_condition(61, 45.0, 60.0) == Condition.rain
    assert wmo_to_condition(45, 45.0, 60.0) == Condition.fog
    assert wmo_to_condition(None, 45.0, 60.0) == Condition.cloudy


def test_current_and_daily_fields() -> None:
    result = normalize_forecast(load("forecast"), NOW)
    current = result.current
    assert current.temp == 29.4
    assert current.feels_like == 33.1
    assert current.condition == Condition.partly_cloudy
    assert current.is_day is True
    assert current.humidity == 68
    assert current.wind_speed == 14.2
    assert current.wind_gust == 27.0
    assert current.wind_dir == 70
    assert current.pressure == 1011.3
    assert current.precip == 0.0
    # from the hourly entry for 14:00 local (index 14)
    assert current.visibility == 10014
    assert current.dew_point == 10.14
    assert current.uv_index == 0.14

    assert len(result.daily) == 10
    first = result.daily[0]
    assert first.date == date(2026, 12, 1)
    assert result.daily[9].date == date(2026, 12, 10)
    assert (first.temp_max, first.temp_min) == (30, 22)
    assert first.condition == Condition.rain
    assert (first.precip_probability, first.precip_sum) == (40, 1.2)
    assert first.uv_index_max == 7.5
    assert first.sunrise is not None and first.sunset is not None
    assert first.sunrise.isoformat() == "2026-12-01T06:15:00+05:30"
    assert (result.sunrise, result.sunset) == (first.sunrise, first.sunset)
    assert result.timezone == "Asia/Kolkata"
    assert result.fetched_at == NOW
    assert result.stale is False


def test_hourly_starts_at_location_current_hour() -> None:
    result = normalize_forecast(load("forecast"), NOW)
    assert len(result.hourly) == 24
    first = result.hourly[0]
    assert first.time.isoformat() == "2026-12-01T14:00:00+05:30"
    assert first.temp == 20.14
    assert first.precip_probability == 14
    assert first.is_day is True
    assert first.condition == Condition.cloudy
    assert result.hourly[-1].time.isoformat() == "2026-12-02T13:00:00+05:30"
    assert result.hourly[-1].temp == 20.37


def dst_raw(first_ts: int, offset: int) -> dict[str, Any]:
    """Upstream shape: real consecutive hours, one offset for the whole payload."""
    return {
        "utc_offset_seconds": offset,
        "timezone": "America/New_York",
        "hourly": {
            "time": [first_ts + i * 3600 for i in range(72)],
            "temperature_2m": list(range(72)),
        },
        # daily.time is midnight at the fixed offset, even past the DST change
        "daily": {"time": [first_ts + i * 86400 for i in range(3)]},
    }


@pytest.mark.parametrize(
    ("midnight", "offset", "expected_start"),
    [
        # fall back: 2026-11-01, request made while still on EDT
        (
            datetime(2026, 11, 1, 4, tzinfo=UTC),
            -14400,
            [
                "2026-11-01T00:00:00-04:00",
                "2026-11-01T01:00:00-04:00",
                "2026-11-01T01:00:00-05:00",
                "2026-11-01T02:00:00-05:00",
            ],
        ),
        # spring forward: 2026-03-08, request made while still on EST
        (
            datetime(2026, 3, 8, 5, tzinfo=UTC),
            -18000,
            [
                "2026-03-08T00:00:00-05:00",
                "2026-03-08T01:00:00-05:00",
                "2026-03-08T03:00:00-04:00",
                "2026-03-08T04:00:00-04:00",
            ],
        ),
    ],
)
def test_hourly_across_dst_change(
    midnight: datetime, offset: int, expected_start: list[str]
) -> None:
    raw = dst_raw(int(midnight.timestamp()), offset)
    result = normalize_forecast(raw, midnight + timedelta(minutes=30))

    stamps = [point.time.timestamp() for point in result.hourly]
    assert stamps == [midnight.timestamp() + i * 3600 for i in range(24)]
    assert [point.temp for point in result.hourly] == list(range(24))
    # the serialized form is what the frontend sees
    wire = json.loads(result.model_dump_json())["hourly"]
    assert [point["time"] for point in wire[:4]] == expected_start
    first_day = midnight.date()
    assert [day.date for day in result.daily[:3]] == [
        first_day + timedelta(days=i) for i in range(3)
    ]


def test_null_fields_become_none() -> None:
    result = normalize_forecast(load("forecast_nulls"), NOW)
    current = result.current
    assert current.uv_index is None
    for name, value in current.model_dump().items():
        if name != "condition":
            assert value is None, name
    assert current.condition == Condition.cloudy
    assert len(result.hourly) == 24
    assert all(point.temp is None for point in result.hourly)
    assert all(point.is_day is None for point in result.hourly)
    # the short array reaches only the first emitted hour
    assert result.hourly[0].precip_probability == 5
    assert all(point.precip_probability is None for point in result.hourly[1:])
    assert len(result.daily) == 10
    assert result.daily[0].temp_max == 31
    assert all(day.temp_max is None for day in result.daily[1:])
    assert all(day.temp_min is None for day in result.daily)
    assert result.sunrise is None and result.sunset is None


@pytest.mark.parametrize(
    "raw",
    [
        {},
        {"current": None, "hourly": None, "daily": None, "timezone": None},
        {"current": [], "hourly": {"time": None}, "daily": {"time": "x"}},
        {"current": {"time": 1796112000, "interval": 900}},
        {"current": {"temperature_2m": None}, "daily": {"temperature_2m_max": [1]}},
    ],
)
def test_payload_without_current_or_hourly_data_is_an_upstream_error(
    raw: dict[str, Any],
) -> None:
    with pytest.raises(UpstreamError):
        normalize_forecast(raw, NOW)


def test_hourly_data_outside_the_window_is_not_usable() -> None:
    raw = load("forecast")
    del raw["current"]
    with pytest.raises(UpstreamError):
        normalize_forecast(raw, NOW + timedelta(days=30))


@pytest.mark.parametrize("keep", ["current", "hourly"])
def test_current_or_hourly_alone_is_enough(keep: str) -> None:
    full = load("forecast")
    raw = {key: full[key] for key in ("utc_offset_seconds", "timezone", keep)}
    result = normalize_forecast(raw, NOW)
    assert len(result.hourly) == 24
    assert len(result.daily) == 10


@pytest.mark.parametrize(
    "extra",
    [
        {},
        {"hourly": None, "daily": None, "timezone": None},
        {"hourly": {"time": None}, "daily": {"time": "x"}},
        {"timezone": "Not/AZone", "utc_offset_seconds": None},
        {"timezone": "../x", "utc_offset_seconds": 10**12},
        {"timezone": chr(0xD800)},
    ],
)
def test_missing_or_malformed_sections_never_raise(extra: dict[str, Any]) -> None:
    result = normalize_forecast({"current": {"temperature_2m": 1}, **extra}, NOW)
    assert result.current.temp == 1
    assert len(result.hourly) == 24
    assert len(result.daily) == 10
    assert result.timezone == "UTC"
    assert result.hourly[0].time.isoformat() == "2026-12-01T08:00:00+00:00"


@pytest.mark.parametrize("offset", [None, "19800", 10**12, HUGE])
def test_offset_falls_back_to_the_zone(offset: object) -> None:
    raw = load("forecast")
    raw["utc_offset_seconds"] = offset
    result = normalize_forecast(raw, NOW)
    assert result.hourly[0].time.isoformat() == "2026-12-01T14:00:00+05:30"
    assert result.hourly[0].temp == 20.14
    assert result.daily[0].date == date(2026, 12, 1)
    assert result.daily[0].temp_max == 30


def test_huge_integers_become_none() -> None:
    raw = load("forecast")
    raw["current"]["temperature_2m"] = HUGE
    raw["current"]["weather_code"] = -HUGE
    raw["hourly"]["temperature_2m"][14] = HUGE
    raw["daily"]["time"][1] = HUGE
    raw["daily"]["sunrise"][0] = HUGE
    result = normalize_forecast(raw, NOW)
    assert result.current.temp is None
    assert result.current.condition == Condition.cloudy
    assert result.hourly[0].temp is None
    assert result.daily[1].temp_max is None
    assert result.sunrise is None

    air = normalize_air_quality({"current": {"us_aqi": HUGE, "pm2_5": HUGE}})
    assert (air.aqi, air.pm2_5, air.main_pollutant) == (None, None, None)

    places = normalize_places(
        {
            "results": [
                {"name": "Bad", "latitude": HUGE, "longitude": 1},
                {"name": "Good", "latitude": 1, "longitude": 2},
            ]
        }
    )
    assert [place.name for place in places] == ["Good"]


@pytest.mark.parametrize(
    ("stamp", "offset"),
    [
        (253402300799, 19800),  # last second of year 9999
        (-62135596800, -18000),  # first second of year 1
        (1e300, 19800),
    ],
)
def test_daily_time_at_the_edge_of_the_calendar_is_ignored(
    stamp: float, offset: int
) -> None:
    raw = load("forecast")
    raw["utc_offset_seconds"] = offset
    raw["daily"]["time"][0] = stamp
    result = normalize_forecast(raw, NOW)
    assert len(result.daily) == 10
    assert any(day.temp_max is not None for day in result.daily)


def test_daily_date_arithmetic_is_guarded() -> None:
    # tested directly: on Windows, fromtimestamp rejects far dates much earlier
    assert _local_date(253402300799, 19800) is None
    assert _local_date(-62135596800, -18000) is None
    assert _local_date(1e300, 0) is None
    assert _local_date(None, 0) is None
    assert _local_date(1796063400, 19800) == date(2026, 12, 1)


def test_unencodable_text_is_rejected() -> None:
    lone, other = chr(0xD800), "a" + chr(0xDFFF)
    point = {"latitude": 1, "longitude": 2}
    raw = {
        "results": [
            {"name": lone, **point},
            {"name": "Ok", "admin1": other, "country": lone, **point},
            {"name": chr(0x1F600), **point},
        ]
    }
    places = normalize_places(raw)
    assert [(p.name, p.admin, p.country) for p in places] == [
        ("Ok", None, None),
        (chr(0x1F600), None, None),
    ]
    for place in places:
        place.model_dump_json()


def test_non_finite_and_non_numeric_values_become_none() -> None:
    raw = load("forecast")
    raw["current"].update(
        temperature_2m=float("nan"),
        apparent_temperature=float("inf"),
        relative_humidity_2m="68",
        surface_pressure=True,
        weather_code=float("nan"),
    )
    raw["daily"]["sunrise"][0] = 10**18
    result = normalize_forecast(raw, NOW)
    assert result.current.temp is None
    assert result.current.feels_like is None
    assert result.current.humidity is None
    assert result.current.pressure is None
    assert result.current.condition == Condition.cloudy
    assert result.sunrise is None
    assert "NaN" not in result.model_dump_json()


@pytest.mark.parametrize("length", [0, 86400])
def test_polar_placeholder_sun_times_become_none(length: int) -> None:
    # upstream sends start == end for polar night and a 24 h span for midnight sun
    raw = load("forecast")
    start = raw["daily"]["time"][0]
    raw["daily"]["sunrise"][0] = start
    raw["daily"]["sunset"][0] = start + length
    result = normalize_forecast(raw, NOW)
    assert result.sunrise is None and result.sunset is None
    assert result.daily[1].sunrise is not None


@pytest.mark.parametrize(
    ("temp_f", "wind_mph", "expected"),
    [
        (104.0, 0.0, Condition.extreme_heat),
        (103.9, 24.0, Condition.clear),  # 24 mph is 38.6 km/h
        (70.0, 25.0, Condition.wind),  # 25 mph is 40.2 km/h
    ],
)
def test_imperial_thresholds_use_payload_units(
    temp_f: float, wind_mph: float, expected: Condition
) -> None:
    raw = load("forecast")
    raw["current_units"] = {"temperature_2m": "°F", "wind_speed_10m": "mp/h"}
    raw["current"].update(
        weather_code=0, temperature_2m=temp_f, wind_speed_10m=wind_mph
    )
    result = normalize_forecast(raw, NOW)
    assert result.current.condition == expected
    assert result.current.temp == temp_f  # values stay in the requested unit


def test_imperial_hourly_and_daily_heat_uses_their_units() -> None:
    raw = load("forecast")
    raw["hourly_units"] = {"temperature_2m": "°F"}
    raw["daily_units"] = {"temperature_2m_max": "°F"}
    raw["hourly"]["temperature_2m"] = [90.0] * 240  # 32 C
    raw["daily"]["temperature_2m_max"] = [104.0] * 10  # 40 C
    result = normalize_forecast(raw, NOW)
    assert result.hourly[0].condition == Condition.cloudy
    assert result.daily[1].condition == Condition.extreme_heat


def test_naive_now_is_rejected() -> None:
    with pytest.raises(ValueError):
        normalize_forecast({}, datetime(2026, 12, 1, 8, 50))


def test_response_round_trips_through_json() -> None:
    result = normalize_forecast(load("forecast"), NOW)
    assert WeatherResponse.model_validate_json(result.model_dump_json()) == result
    assert [unit.value for unit in Units] == ["metric", "imperial"]


def test_air_quality() -> None:
    result = normalize_air_quality(load("air_quality"))
    assert (result.aqi, result.pm2_5, result.pm10) == (82, 27.4, 51.0)
    assert result.main_pollutant == "pm2_5"  # 27.4/15 > 51/45


@pytest.mark.parametrize(
    ("pm2_5", "pm10", "expected"),
    [
        (10.0, 90.0, "pm10"),
        (None, 1.0, "pm10"),
        (1.0, None, "pm2_5"),
        (0.0, 0.0, "pm2_5"),
        (None, None, None),
    ],
)
def test_main_pollutant(
    pm2_5: float | None, pm10: float | None, expected: str | None
) -> None:
    raw = {"current": {"pm2_5": pm2_5, "pm10": pm10}}
    assert normalize_air_quality(raw).main_pollutant == expected


def test_air_quality_without_data() -> None:
    result = normalize_air_quality({})
    assert result.model_dump() == {
        "aqi": None,
        "pm2_5": None,
        "pm10": None,
        "main_pollutant": None,
    }


def test_places() -> None:
    raw = {
        "results": [
            {
                "name": "Chennai",
                "admin1": "Tamil Nadu",
                "country": "India",
                "latitude": 13.08784,
                "longitude": 80.27847,
            },
            {"name": "Bare", "latitude": 0, "longitude": 0},
            {"latitude": 1.0, "longitude": 2.0},
            {"name": "", "latitude": 1.0, "longitude": 2.0},
            {"name": "NoLat", "longitude": 2.0},
            {"name": "NoLon", "latitude": 2.0, "longitude": None},
            None,
        ]
    }
    assert [place.model_dump() for place in normalize_places(raw)] == [
        {
            "name": "Chennai",
            "admin": "Tamil Nadu",
            "country": "India",
            "lat": 13.08784,
            "lon": 80.27847,
        },
        {"name": "Bare", "admin": None, "country": None, "lat": 0.0, "lon": 0.0},
    ]


@pytest.mark.parametrize("raw", [{"generationtime_ms": 0.05}, {"results": None}])
def test_places_without_results(raw: dict[str, Any]) -> None:
    assert normalize_places(raw) == []
