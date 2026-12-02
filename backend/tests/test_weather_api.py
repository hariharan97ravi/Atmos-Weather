import asyncio
import json
import time
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import httpx
import pytest
import respx
from fastapi import Request
from fastapi.testclient import TestClient
from pydantic import TypeAdapter, ValidationError

from app.config import Settings
from app.dependencies import get_client_ip
from app.exceptions import BusyError
from app.main import create_app
from app.routers.places import SearchQuery
from app.schemas.weather import Units, WeatherResponse

FORECAST = "https://api.open-meteo.com/v1/forecast"
AIR = "https://air-quality-api.open-meteo.com/v1/air-quality"
SEARCH = "https://geocoding-api.open-meteo.com/v1/search"
WEATHER_URL = "/api/v1/weather?lat=13.082712&lon=80.270718"
AIR_URL = "/api/v1/air-quality?lat=13.082712&lon=80.270718"
SEARCH_PATH = "/api/v1/places/search"
FIXTURES = Path(__file__).parent / "fixtures"
PLACES = {"results": [{"name": "Chennai", "latitude": 13.08784, "longitude": 80.27847}]}


def load(name: str) -> dict[str, Any]:
    data: dict[str, Any] = json.loads(
        (FIXTURES / f"{name}.json").read_text(encoding="utf-8")
    )
    return data


@pytest.fixture(autouse=True)
def upstream() -> Iterator[respx.MockRouter]:
    """Every test is mocked, so an unexpected upstream call fails instead of leaving."""
    with respx.mock(assert_all_called=False) as router:
        yield router


@pytest.fixture
def forecast(upstream: respx.MockRouter) -> respx.Route:
    return upstream.get(url__startswith=FORECAST).respond(json=load("forecast"))


@pytest.fixture
def air(upstream: respx.MockRouter) -> respx.Route:
    return upstream.get(url__startswith=AIR).respond(json=load("air_quality"))


@pytest.fixture
def search(upstream: respx.MockRouter) -> respx.Route:
    return upstream.get(url__startswith=SEARCH).respond(json=PLACES)


@contextmanager
def running(**overrides: Any) -> Iterator[TestClient]:
    with TestClient(create_app(Settings(**overrides))) as client:
        yield client


def app_state(client: TestClient) -> Any:
    return client.app.state  # type: ignore[attr-defined]


class CacheClock:
    def __init__(self) -> None:
        self.now = 5000.0

    def __call__(self) -> float:
        return self.now


def freeze_caches(client: TestClient) -> CacheClock:
    """One fake clock for both caches, so header ages are exact."""
    clock = CacheClock()
    weather = app_state(client).weather_service
    for upstream in (weather._forecast, weather._search):
        upstream.cache._clock = clock
    return clock


def assert_busy(response: Any, retry_after: int | None = None) -> None:
    assert response.status_code == 503
    body = response.json()
    assert set(body) == {"error", "retry_after"}
    assert body["error"] == "busy"
    assert response.headers["retry-after"] == str(body["retry_after"])
    assert response.headers["cache-control"] == "no-store"
    if retry_after is not None:
        assert body["retry_after"] == retry_after


def test_unmocked_upstream_call_fails_the_test() -> None:
    with running() as client:
        # the unhandled-error middleware turns respx's AssertionError into a 500
        assert client.get(WEATHER_URL).status_code == 500


def test_second_request_in_same_cell_hits_cache(forecast: respx.Route) -> None:
    with running() as client:
        freeze_caches(client)
        first = client.get(WEATHER_URL)
        second = client.get("/api/v1/weather?lat=13.11&lon=80.29")
    assert first.status_code == 200
    assert second.json() == first.json()
    assert first.json()["stale"] is False
    assert forecast.call_count == 1
    params = forecast.calls.last.request.url.params
    assert (params["latitude"], params["longitude"]) == ("13.1", "80.3")
    # no time has passed on the cache clock, so both have the full TTL left
    expected = "public, max-age=1800, stale-while-revalidate=60"
    assert first.headers["cache-control"] == expected
    assert second.headers["cache-control"] == expected


@pytest.mark.parametrize(
    ("path", "url", "ttl_setting", "payload"),
    [
        (WEATHER_URL, FORECAST, "forecast_ttl_s", "forecast"),
        (AIR_URL, AIR, "air_quality_ttl_s", "air_quality"),
        (f"{SEARCH_PATH}?q=chennai", SEARCH, "search_ttl_s", None),
    ],
)
def test_cache_control_for_fetched_cached_and_stale_answers(
    path: str,
    url: str,
    ttl_setting: str,
    payload: str | None,
    upstream: respx.MockRouter,
) -> None:
    route = upstream.get(url__startswith=url)
    route.side_effect = [
        httpx.Response(200, json=load(payload) if payload else PLACES),
        httpx.Response(500),
    ]
    with running(**{ttl_setting: 1800}, upstream_cooldown_s=0) as client:
        clock = freeze_caches(client)
        fetched = client.get(path)
        clock.now += 1000
        cached = client.get(path)
        clock.now += 1000  # past the TTL, and upstream now fails
        stale = client.get(path)
    assert route.call_count == 2
    assert fetched.headers["cache-control"] == (
        "public, max-age=1800, stale-while-revalidate=60"
    )
    assert cached.headers["cache-control"] == (
        "public, max-age=800, stale-while-revalidate=60"
    )
    assert stale.status_code == 200
    assert stale.headers["cache-control"] == "public, max-age=60"


def test_units_are_part_of_cache_key(forecast: respx.Route) -> None:
    with running() as client:
        for units in ("metric", "imperial", "metric", "imperial"):
            assert client.get(f"{WEATHER_URL}&units={units}").status_code == 200
    assert forecast.call_count == 2
    assert forecast.calls.last.request.url.params["temperature_unit"] == "fahrenheit"


@pytest.mark.parametrize("path", ["/api/v1/weather", "/api/v1/air-quality"])
@pytest.mark.parametrize(
    "query",
    [
        "lat=91&lon=0",
        "lat=-90.5&lon=0",
        "lat=0&lon=181",
        "lat=0&lon=-181",
        "lat=nan&lon=0",
        "lat=0&lon=inf",
        "lat=0&lon=-Infinity",
        "lat=13.082712abc&lon=80.270718",
        "lat=13.082712",
        "lat=913.082712&lon=80.270718",
    ],
)
def test_invalid_lat_lon_422(path: str, query: str) -> None:
    with running() as client:
        response = client.get(f"{path}?{query}")
    assert response.status_code == 422
    assert response.headers["cache-control"] == "no-store"
    for item in response.json()["detail"]:
        assert set(item) == {"type", "loc", "msg"}
    for secret in ("13.082712", "80.270718"):
        assert secret not in response.text


def test_coordinate_bounds_are_inclusive(forecast: respx.Route) -> None:
    with running() as client:
        assert client.get("/api/v1/weather?lat=90&lon=-180").status_code == 200
        assert client.get("/api/v1/weather?lat=-90&lon=180").status_code == 200


def test_unknown_units_422() -> None:
    with running() as client:
        response = client.get(f"{WEATHER_URL}&units=kelvin")
    assert response.status_code == 422
    assert "kelvin" not in response.text


def test_air_quality_is_cached_on_rounded_cell(air: respx.Route) -> None:
    with running() as client:
        first = client.get(AIR_URL)
        second = client.get("/api/v1/air-quality?lat=13.11&lon=80.29")
    assert first.json() == {
        "aqi": 82,
        "pm2_5": 27.4,
        "pm10": 51.0,
        "main_pollutant": "pm2_5",
    }
    assert second.json() == first.json()
    assert air.call_count == 1
    assert air.calls.last.request.url.params["latitude"] == "13.1"
    assert first.headers["cache-control"] == (
        "public, max-age=1800, stale-while-revalidate=60"
    )


def test_search_strips_and_casefolds_for_cache(search: respx.Route) -> None:
    with running() as client:
        first = client.get(SEARCH_PATH, params={"q": "  Chennai  "})
        second = client.get(SEARCH_PATH, params={"q": "CHENNAI"})
    assert first.status_code == 200
    assert first.json()[0]["name"] == "Chennai"
    assert second.json() == first.json()
    assert search.call_count == 1
    assert search.calls.last.request.url.params["name"] == "Chennai"
    assert first.headers["cache-control"] == (
        "public, max-age=86400, stale-while-revalidate=60"
    )


@pytest.mark.parametrize(
    ("q", "status"),
    [
        ("", 422),
        ("a", 422),
        ("   a   ", 422),
        ("ab", 200),
        ("x" * 80, 200),
        ("  " + "x" * 80 + "  ", 200),
        ("x" * 81, 422),
        ("x" * 1000, 422),
        ("x" * 20_000, 414),  # over the query string cap
        ("\U0001f600" * 80, 200),  # the longest valid query still fits under it
    ],
)
def test_search_query_length_limits(q: str, status: int, search: respx.Route) -> None:
    with running() as client:
        response = client.get(SEARCH_PATH, params={"q": q})
    assert response.status_code == status
    assert search.call_count == (1 if status == 200 else 0)
    if status != 200:
        assert len(response.text) < 500


def test_search_rejects_text_that_is_not_utf8_encodable() -> None:
    # HTTP decoding cannot produce this, so the query type is checked directly.
    with pytest.raises(ValidationError):
        TypeAdapter(SearchQuery).validate_python("ab\ud800")


def test_empty_search_result_is_cached(upstream: respx.MockRouter) -> None:
    route = upstream.get(url__startswith=SEARCH).respond(json={})
    with running() as client:
        assert client.get(SEARCH_PATH, params={"q": "zzzz"}).json() == []
        assert client.get(SEARCH_PATH, params={"q": "zzzz"}).json() == []
    assert route.call_count == 1


@pytest.mark.parametrize(
    "failure",
    [
        httpx.Response(500),
        httpx.Response(200, text="not json"),
        # the client accepts it, normalization does not
        httpx.Response(200, json={}),
    ],
)
def test_upstream_failure_serves_stale_with_flag(
    failure: httpx.Response, upstream: respx.MockRouter
) -> None:
    route = upstream.get(url__startswith=FORECAST)
    route.side_effect = [
        httpx.Response(200, json=load("forecast")),
        failure,
        failure,
    ]
    with running(forecast_ttl_s=0, upstream_cooldown_s=0) as client:
        warm = client.get(WEATHER_URL)
        stale = client.get(WEATHER_URL)
        again = client.get(WEATHER_URL)
    assert warm.json()["stale"] is False
    assert stale.status_code == 200
    assert stale.json() == warm.json() | {"stale": True}
    # the failed payload did not replace the good one
    assert again.json() == stale.json()
    assert stale.headers["cache-control"] == "public, max-age=60"
    assert route.call_count == 3


@pytest.mark.parametrize(
    "bad", [{}, {"current": None}, {"current": {}}, {"error": True}]
)
def test_unusable_air_quality_keeps_cached_data(
    bad: dict[str, Any], upstream: respx.MockRouter
) -> None:
    route = upstream.get(url__startswith=AIR)
    route.side_effect = [
        httpx.Response(200, json=load("air_quality")),
        httpx.Response(200, json=bad),
        httpx.Response(500),
    ]
    with running(air_quality_ttl_s=0) as client:
        warm = client.get(AIR_URL)
        for _ in range(2):
            stale = client.get(AIR_URL)
            assert stale.status_code == 200
            assert stale.json() == warm.json()
            assert stale.headers["cache-control"] == "public, max-age=60"


def test_air_quality_all_null_values_are_legitimate(
    upstream: respx.MockRouter,
) -> None:
    upstream.get(url__startswith=AIR).respond(
        json={"current": {"us_aqi": None, "pm2_5": None, "pm10": None}}
    )
    with running() as client:
        response = client.get(AIR_URL)
    assert response.status_code == 200
    assert response.json()["aqi"] is None


@pytest.mark.parametrize(
    "bad",
    [[1], {"error": True}, {"results": "oops"}, {"results": [{"name": "no coords"}]}],
)
def test_unusable_search_payload_keeps_cached_data(
    bad: Any, upstream: respx.MockRouter
) -> None:
    route = upstream.get(url__startswith=SEARCH)
    route.side_effect = [
        httpx.Response(200, json=PLACES),
        httpx.Response(200, json=bad),
        httpx.Response(500),
    ]
    with running(search_ttl_s=0) as client:
        warm = client.get(SEARCH_PATH, params={"q": "chennai"})
        for _ in range(2):
            stale = client.get(SEARCH_PATH, params={"q": "chennai"})
            assert stale.status_code == 200
            assert stale.json() == warm.json()
            assert stale.headers["cache-control"] == "public, max-age=60"


@pytest.mark.parametrize(
    ("path", "url"),
    [
        (WEATHER_URL, FORECAST),
        (AIR_URL, AIR),
        (f"{SEARCH_PATH}?q=chennai", SEARCH),
    ],
)
def test_upstream_failure_cold_cache_returns_503_busy(
    path: str, url: str, upstream: respx.MockRouter
) -> None:
    upstream.get(url__startswith=url).mock(side_effect=httpx.ConnectError("down"))
    with running() as client:
        assert_busy(client.get(path), retry_after=60)


@pytest.mark.parametrize("path", [WEATHER_URL, AIR_URL, f"{SEARCH_PATH}?q=chennai"])
def test_budget_exhausted_cold_cache_returns_503_busy(path: str) -> None:
    with running(upstream_minute_limit=10**9, upstream_hour_limit=10**9) as client:
        app_state(client).budget.record(8000)
        response = client.get(path)
    midnight = datetime.now(UTC).replace(
        hour=0, minute=0, second=0, microsecond=0
    ) + timedelta(days=1)
    assert_busy(response)
    expected = midnight.timestamp() - time.time()
    assert abs(response.json()["retry_after"] - expected) <= 2


def test_minute_budget_block_reports_the_minute_window() -> None:
    with running() as client:
        app_state(client).budget.record(480)
        response = client.get(WEATHER_URL)
    assert_busy(response)
    assert 1 <= response.json()["retry_after"] <= 60


def test_budget_exhausted_warm_cache_still_200(forecast: respx.Route) -> None:
    with running() as client:
        client.get(WEATHER_URL)
        app_state(client).budget.record(8000)
        response = client.get(WEATHER_URL)
    assert response.status_code == 200
    assert response.json()["stale"] is False
    assert forecast.call_count == 1


def test_budget_exhausted_serves_expired_entry_without_upstream_call(
    forecast: respx.Route,
) -> None:
    with running(forecast_ttl_s=0) as client:
        client.get(WEATHER_URL)
        app_state(client).budget.record(8000)
        response = client.get(WEATHER_URL)
    assert response.status_code == 200
    assert response.json()["stale"] is True
    assert forecast.call_count == 1


def test_upstream_calls_count_against_the_budget(forecast: respx.Route) -> None:
    with running(upstream_daily_limit=1) as client:
        assert client.get(WEATHER_URL).status_code == 200
        assert_busy(client.get("/api/v1/weather?lat=1&lon=2"))
    assert forecast.call_count == 1


def assert_limited(response: Any, window_s: int) -> None:
    assert response.status_code == 429
    body = response.json()
    assert body["error"] == "rate_limited"
    assert 1 <= body["retry_after"] <= window_s
    assert response.headers["retry-after"] == str(body["retry_after"])
    assert response.headers["cache-control"] == "no-store"


def test_rate_limit_returns_429_with_retry_after(forecast: respx.Route) -> None:
    with running() as client:
        for _ in range(60):
            assert client.get(WEATHER_URL).status_code == 200
        assert_limited(client.get(WEATHER_URL), 60)
        # one shared allowance across the API, none spent on health checks
        assert_limited(client.get(AIR_URL), 60)
        assert_limited(client.get(f"{SEARCH_PATH}?q=chennai"), 60)
        assert client.get("/health").status_code == 200


def test_invalid_requests_count_against_the_rate_limit() -> None:
    with running(rate_limit_per_min=2) as client:
        assert client.get("/api/v1/weather?lat=91&lon=0").status_code == 422
        assert client.get(f"{SEARCH_PATH}?q=a").status_code == 422
        assert_limited(client.get(WEATHER_URL), 60)


def test_search_has_its_own_limit_and_rejections_cost_nothing(
    forecast: respx.Route, search: respx.Route
) -> None:
    with running(rate_limit_per_min=21) as client:
        for _ in range(20):
            assert client.get(f"{SEARCH_PATH}?q=chennai").status_code == 200
        for _ in range(5):
            assert_limited(client.get(f"{SEARCH_PATH}?q=chennai"), 60)
        assert client.get(WEATHER_URL).status_code == 200
        assert_limited(client.get(WEATHER_URL), 60)


def test_distinct_cells_limit_covers_weather_and_air_quality(
    forecast: respx.Route, air: respx.Route
) -> None:
    with running(distinct_cells_per_hour=2) as client:
        assert client.get("/api/v1/weather?lat=1&lon=1").status_code == 200
        # same cell: other kind, other units, nearby point
        assert client.get("/api/v1/air-quality?lat=1.01&lon=1").status_code == 200
        url = "/api/v1/weather?lat=1&lon=1.02&units=imperial"
        assert client.get(url).status_code == 200
        assert client.get("/api/v1/air-quality?lat=2&lon=2").status_code == 200
        calls = (forecast.call_count, air.call_count)
        assert_limited(client.get("/api/v1/weather?lat=3&lon=3"), 3600)
        assert_limited(client.get("/api/v1/air-quality?lat=3&lon=3"), 3600)
        assert (forecast.call_count, air.call_count) == calls
        assert client.get("/api/v1/weather?lat=2&lon=2").status_code == 200


async def test_client_ip_ignores_forwarding_headers() -> None:
    headers = [(b"x-forwarded-for", b"1.2.3.4"), (b"cf-connecting-ip", b"5.6.7.8")]
    scope = {"type": "http", "headers": headers, "client": ("10.0.0.1", 123)}
    assert await get_client_ip(Request(scope)) == "10.0.0.1"
    assert await get_client_ip(Request(scope | {"client": None})) == "unknown"


def test_other_http_errors_are_not_cacheable() -> None:
    with running() as client:
        assert client.get("/api/v1/nope").headers["cache-control"] == "no-store"
        assert client.post(WEATHER_URL).headers["cache-control"] == "no-store"


def test_each_app_has_its_own_state_and_closes_its_client() -> None:
    with running() as first, running() as second:
        one, two = app_state(first), app_state(second)
        for name in ("budget", "http", "request_limiter", "weather_service"):
            assert getattr(one, name) is not getattr(two, name)
        assert one.http.timeout == httpx.Timeout(5.0)
        assert not one.http.is_closed
    assert one.http.is_closed and two.http.is_closed


def slow(response: httpx.Response) -> Any:
    async def respond(request: httpx.Request) -> httpx.Response:
        await asyncio.sleep(0.02)
        return response

    return respond


async def test_concurrent_misses_make_one_upstream_call(
    upstream: respx.MockRouter,
) -> None:
    route = upstream.get(url__startswith=FORECAST)
    route.side_effect = slow(httpx.Response(200, json=load("forecast")))
    app = create_app(Settings())
    weather = app.state.weather_service
    results = await asyncio.gather(
        *(weather.get_weather(13.08, 80.27, Units.metric) for _ in range(10))
    )
    assert route.call_count == 1
    assert all(isinstance(r[0], WeatherResponse) for r in results)
    assert all(r[1:] == (False, 1800) for r in results)
    assert results[0][0] is not results[1][0]
    assert not weather._in_flight
    await app.state.http.aclose()


async def test_concurrent_failure_is_shared_and_leaves_nothing_behind(
    upstream: respx.MockRouter,
) -> None:
    route = upstream.get(url__startswith=FORECAST)
    route.side_effect = slow(httpx.Response(500))
    app = create_app(Settings(upstream_cooldown_s=0))
    weather = app.state.weather_service
    results = await asyncio.gather(
        *(weather.get_weather(1.0, 2.0, "metric") for _ in range(5)),
        return_exceptions=True,
    )
    assert route.call_count == 1
    assert all(isinstance(r, BusyError) for r in results)
    assert not weather._in_flight
    # the next request tries again
    with pytest.raises(BusyError):
        await weather.get_weather(1.0, 2.0, "metric")
    assert route.call_count == 2
    await app.state.http.aclose()


async def test_cancelled_waiter_does_not_cancel_the_shared_call(
    upstream: respx.MockRouter,
) -> None:
    route = upstream.get(url__startswith=FORECAST)
    route.side_effect = slow(httpx.Response(200, json=load("forecast")))
    app = create_app(Settings())
    weather = app.state.weather_service
    first = asyncio.create_task(weather.get_weather(1.0, 2.0, "metric"))
    second = asyncio.create_task(weather.get_weather(1.0, 2.0, "metric"))
    await asyncio.sleep(0.005)
    first.cancel()
    weather_response, stale, _ = await second
    assert weather_response.stale is stale is False
    assert first.cancelled()
    assert route.call_count == 1
    assert not weather._in_flight
    await app.state.http.aclose()


class FakeClock:
    def __init__(self) -> None:
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now


def fake_cooldown_clock(client: TestClient) -> FakeClock:
    clock = FakeClock()
    app_state(client).weather_service.clock = clock
    return clock


@pytest.mark.parametrize(
    "outage",
    [
        httpx.ConnectError("down"),
        httpx.ReadTimeout("slow"),
        httpx.Response(500),
        httpx.Response(503),
        httpx.Response(429),
    ],
)
def test_outage_starts_a_cooldown_without_upstream_calls(
    outage: httpx.Response | Exception, upstream: respx.MockRouter
) -> None:
    route = upstream.get(url__startswith=FORECAST)
    route.side_effect = [outage, httpx.Response(200, json=load("forecast"))]
    with running() as client:
        clock = fake_cooldown_clock(client)
        assert_busy(client.get(WEATHER_URL), retry_after=60)
        assert_busy(client.get("/api/v1/weather?lat=1&lon=2"), retry_after=20)
        clock.now += 19.5
        assert_busy(client.get(WEATHER_URL), retry_after=1)
        assert route.call_count == 1
        clock.now += 0.5
        assert client.get(WEATHER_URL).status_code == 200
    assert route.call_count == 2


@pytest.mark.parametrize(
    "failure",
    [
        httpx.Response(400),
        httpx.Response(404),
        httpx.Response(302),
        httpx.Response(200, text="not json"),
        httpx.Response(200, json=[1]),
        httpx.Response(200, json={}),
        httpx.DecodingError("bad gzip"),
    ],
)
def test_bad_responses_do_not_start_a_cooldown(
    failure: httpx.Response | Exception, upstream: respx.MockRouter
) -> None:
    route = upstream.get(url__startswith=FORECAST)
    route.side_effect = [failure, failure]
    with running() as client:
        assert_busy(client.get(WEATHER_URL), retry_after=60)
        assert_busy(client.get(WEATHER_URL), retry_after=60)
    assert route.call_count == 2


def test_cooldown_serves_stale_without_calling_upstream(
    upstream: respx.MockRouter,
) -> None:
    route = upstream.get(url__startswith=FORECAST)
    route.side_effect = [
        httpx.Response(200, json=load("forecast")),
        httpx.Response(500),
    ]
    with running(forecast_ttl_s=0) as client:
        client.get(WEATHER_URL)
        assert client.get(WEATHER_URL).json()["stale"] is True
        during = client.get(WEATHER_URL)
    assert during.status_code == 200
    assert during.json()["stale"] is True
    assert route.call_count == 2


def test_cooldown_is_per_upstream(
    upstream: respx.MockRouter, air: respx.Route, search: respx.Route
) -> None:
    forecast = upstream.get(url__startswith=FORECAST).respond(500)
    with running() as client:
        assert_busy(client.get(WEATHER_URL))
        assert client.get(AIR_URL).status_code == 200
        assert client.get(f"{SEARCH_PATH}?q=chennai").status_code == 200
    assert (forecast.call_count, air.call_count, search.call_count) == (1, 1, 1)


def test_cooldown_length_is_a_setting(upstream: respx.MockRouter) -> None:
    upstream.get(url__startswith=FORECAST).respond(500)
    with running(upstream_cooldown_s=5) as client:
        fake_cooldown_clock(client)
        client.get(WEATHER_URL)
        assert_busy(client.get(WEATHER_URL), retry_after=5)


def seconds_to_utc_midnight() -> float:
    return 86400 - time.time() % 86400


def test_search_budget_limits_only_search(
    forecast: respx.Route, air: respx.Route, search: respx.Route
) -> None:
    with running(search_daily_budget=2, search_ttl_s=0) as client:
        for q in ("chennai", "delhi"):
            assert client.get(SEARCH_PATH, params={"q": q}).status_code == 200
        cold = client.get(SEARCH_PATH, params={"q": "mumbai"})
        warm = client.get(SEARCH_PATH, params={"q": "chennai"})
        assert client.get(WEATHER_URL).status_code == 200
        assert client.get(AIR_URL).status_code == 200
    assert_busy(cold)
    assert abs(cold.json()["retry_after"] - seconds_to_utc_midnight()) <= 2
    assert warm.status_code == 200
    assert warm.headers["cache-control"] == "public, max-age=60"
    assert search.call_count == 2


def test_only_search_calls_count_against_the_search_budget(
    forecast: respx.Route, air: respx.Route, search: respx.Route
) -> None:
    with running(search_daily_budget=1) as client:
        client.get(WEATHER_URL)
        client.get(AIR_URL)
        assert client.get(SEARCH_PATH, params={"q": "chennai"}).status_code == 200


def test_search_calls_also_count_against_the_global_budget(
    search: respx.Route,
) -> None:
    with running(upstream_daily_limit=1) as client:
        assert client.get(SEARCH_PATH, params={"q": "chennai"}).status_code == 200
        assert_busy(client.get(WEATHER_URL))


def test_search_has_its_own_smaller_cache() -> None:
    with running() as client:
        weather = app_state(client).weather_service
    assert weather._search.cache is not weather._forecast.cache
    assert weather._air.cache is weather._forecast.cache
    assert weather._search.cache.max_entries == 1000
    assert weather._forecast.cache.max_entries == 5000


@pytest.mark.parametrize(
    ("path", "method"),
    [(WEATHER_URL, "get_weather"), (AIR_URL, "get_air_quality")],
)
def test_only_rounded_coordinates_reach_the_service(
    path: str, method: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    seen: list[tuple[float, float]] = []

    async def spy(lat: float, lon: float, *args: object) -> None:
        seen.append((lat, lon))
        raise BusyError(1)

    with running() as client:
        monkeypatch.setattr(app_state(client).weather_service, method, spy)
        client.get(path)
    assert seen == [(13.1, 80.3)]


OVERRIDES = {
    "upstream_forecast_url": "http://127.0.0.1:8099/v1/forecast",
    "upstream_air_quality_url": "http://127.0.0.1:8099/v1/air-quality",
    "upstream_search_url": "http://127.0.0.1:8099/v1/search",
}


@pytest.mark.parametrize("field", list(OVERRIDES))
def test_upstream_url_override_rejected_in_production(
    field: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    production = {"app_env": "production", "origin_secret": "x"}
    with pytest.raises(ValidationError) as error:
        Settings(**production, **{field: OVERRIDES[field]})
    assert field.upper() in str(error.value)
    assert "8099" not in str(error.value)
    # the same from the environment, where it would really come from
    monkeypatch.setenv(field.upper(), OVERRIDES[field])
    with pytest.raises(ValidationError) as error:
        Settings(**production)
    assert "8099" not in str(error.value)
    # unset or empty is allowed
    monkeypatch.setenv(field.upper(), " ")
    assert getattr(Settings(**production), field) is None


@pytest.mark.parametrize(
    ("path", "field", "default"),
    [
        (WEATHER_URL, "upstream_forecast_url", FORECAST),
        (AIR_URL, "upstream_air_quality_url", AIR),
        (f"{SEARCH_PATH}?q=chennai", "upstream_search_url", SEARCH),
    ],
)
def test_upstream_override_used_in_development(
    path: str, field: str, default: str, upstream: respx.MockRouter
) -> None:
    payloads = {
        "upstream_forecast_url": load("forecast"),
        "upstream_air_quality_url": load("air_quality"),
        "upstream_search_url": PLACES,
    }
    override = upstream.get(url__startswith=OVERRIDES[field]).respond(
        json=payloads[field]
    )
    real = upstream.get(url__startswith=default).respond(500)
    with running(**OVERRIDES) as client:
        assert client.get(path).status_code == 200
    assert (override.call_count, real.call_count) == (1, 0)
    assert override.calls.last.request.url.host == "127.0.0.1"
