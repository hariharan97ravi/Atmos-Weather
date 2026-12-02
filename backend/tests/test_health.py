from typing import Any

import pytest
import respx
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.config import Settings
from app.main import create_app


def test_health_returns_ok() -> None:
    response = TestClient(create_app()).get("/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


def test_ready_returns_ok() -> None:
    response = TestClient(create_app()).get("/ready")
    assert response.status_code == 200


def test_settings_defaults_match_spec(monkeypatch: pytest.MonkeyPatch) -> None:
    for name in Settings.model_fields:
        monkeypatch.delenv(name.upper(), raising=False)
    assert Settings().model_dump() == {
        "app_env": "development",
        "forecast_ttl_s": 1800,
        "air_quality_ttl_s": 1800,
        "search_ttl_s": 86400,
        "stale_ttl_s": 86400,
        "rate_limit_per_min": 60,
        "search_limit_per_min": 20,
        "distinct_cells_per_hour": 30,
        "upstream_daily_limit": 10000,
        "upstream_soft_ratio": 0.8,
        "upstream_minute_limit": 600,
        "upstream_hour_limit": 5000,
        "upstream_cooldown_s": 20,
        "search_daily_budget": 1000,
        "origin_secret": None,
        "allowed_origins": ["http://localhost:5173"],
        "maintenance_mode": False,
        "sentry_dsn": None,
        "upstream_forecast_url": None,
        "upstream_air_quality_url": None,
        "upstream_search_url": None,
    }


SECRET = "s3cret-origin-value"
ORIGIN = "http://localhost:5173"


def maintenance_client() -> TestClient:
    return TestClient(
        create_app(Settings(maintenance_mode=True, origin_secret=SECRET)),
        headers={"X-Origin-Secret": SECRET, "Origin": ORIGIN},
    )


def assert_maintenance(response: Any) -> None:
    assert response.status_code == 503
    assert response.json() == {"error": "maintenance", "retry_after": 300}
    assert response.headers["retry-after"] == "300"
    assert response.headers["cache-control"] == "no-store"
    # still wrapped by the security, CORS and logging middleware
    assert response.headers["x-content-type-options"] == "nosniff"
    assert response.headers["content-security-policy"].startswith("default-src 'none'")
    assert response.headers["access-control-allow-origin"] == ORIGIN
    assert response.headers["x-request-id"]


@respx.mock  # no routes: any upstream call would fail the request
def test_maintenance_blocks_api_but_not_health() -> None:
    client = maintenance_client()
    for path in (
        "/api/v1/weather?lat=13.082712&lon=80.270718",
        "/api/v1/air-quality?lat=13.082712&lon=80.270718",
        "/api/v1/places/search?q=chennai",
        "/api/v1/weather?lat=999&lon=0",  # invalid input is not even read
        "/api/v1/nope",
    ):
        assert_maintenance(client.get(path))
    assert_maintenance(client.post("/api/v1/weather"))
    assert client.get("/health").status_code == 200
    assert client.get("/health").json() == {"status": "ok"}
    assert respx.calls.call_count == 0


def test_maintenance_ready_is_503() -> None:
    assert_maintenance(maintenance_client().get("/ready"))


def test_maintenance_keeps_the_origin_lock_and_preflight() -> None:
    client = TestClient(
        create_app(Settings(maintenance_mode=True, origin_secret=SECRET))
    )
    # a direct hit still gets the lock's 403, not a hint that we are down
    assert client.get("/api/v1/places/search?q=chennai").status_code == 403
    preflight = client.options(
        "/api/v1/weather",
        headers={
            "X-Origin-Secret": SECRET,
            "Origin": ORIGIN,
            "Access-Control-Request-Method": "GET",
        },
    )
    assert preflight.status_code == 200


@pytest.mark.parametrize(
    "url",
    [
        "ftp://127.0.0.1/forecast",
        "file:///etc/passwd",
        "javascript:alert(1)",
        "not a url",
        "http://",
        "127.0.0.1:8099/forecast",
    ],
)
def test_upstream_override_must_be_an_http_url(url: str) -> None:
    for field in ("upstream_forecast_url", "upstream_air_quality_url"):
        with pytest.raises(ValidationError) as error:
            Settings(**{field: url})
        assert url not in str(error.value)
        assert "http" in str(error.value)
    assert Settings(upstream_search_url="https://127.0.0.1:8099/v1/search")


@pytest.mark.parametrize(
    ("field", "bad"),
    [
        ("forecast_ttl_s", -1),
        ("air_quality_ttl_s", -1),
        ("search_ttl_s", -1),
        ("stale_ttl_s", -1),
        ("upstream_cooldown_s", -1),
        ("rate_limit_per_min", 0),
        ("search_limit_per_min", 0),
        ("distinct_cells_per_hour", 0),
        ("upstream_daily_limit", 0),
        ("upstream_minute_limit", 0),
        ("upstream_hour_limit", 0),
        ("search_daily_budget", 0),
        ("upstream_soft_ratio", 0),
        ("upstream_soft_ratio", 1.5),
    ],
)
def test_limits_and_ttls_reject_impossible_values(field: str, bad: float) -> None:
    with pytest.raises(ValidationError):
        Settings(**{field: bad})
