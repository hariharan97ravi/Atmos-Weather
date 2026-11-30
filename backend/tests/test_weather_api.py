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
    with running() as client, pytest.raises(AssertionError, match="not mocked"):
        client.get(WEATHER_URL)


def test_second_request_in_same_cell_hits_cache(forecast: respx.Route) -> None:
    with running() as client:
        first = client.get(WEATHER_URL)
        second = client.get("/api/v1/weather?lat=13.11&lon=80.29")
    assert first.status_code == 200
    assert second.json() == first.json()
    assert first.json()["stale"] is False
    assert forecast.call_count == 1
    params = forecast.calls.last.request.url.params
    assert (params["latitude"], params["longitude"]) == ("13.1", "80.3")
    expected = "public, max-age=600, stale-while-revalidate=600"
    assert first.headers["cache-control"] == expected
    assert second.headers["cache-control"] == expected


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
        "public, max-age=1800, stale-while-revalidate=1800"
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
        "public, max-age=86400, stale-while-revalidate=86400"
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
        ("x" * 20_000, 422),
    ],
)
def test_search_query_length_limits(q: str, status: int, search: respx.Route) -> None:
    with running() as client:
        response = client.get(SEARCH_PATH, params={"q": q})
    assert response.status_code == status
    assert search.call_count == (1 if status == 200 else 0)
    if status == 422:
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
    with running(forecast_ttl_s=0) as client:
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
    assert all(isinstance(r, WeatherResponse) for r in results)
    assert results[0] is not results[1]
    assert not weather._in_flight
    await app.state.http.aclose()


async def test_concurrent_failure_is_shared_and_leaves_nothing_behind(
    upstream: respx.MockRouter,
) -> None:
    route = upstream.get(url__startswith=FORECAST)
    route.side_effect = slow(httpx.Response(500))
    app = create_app(Settings())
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
    assert (await second).stale is False
    assert first.cancelled()
    assert route.call_count == 1
    assert not weather._in_flight
    await app.state.http.aclose()
