import pytest
from fastapi.testclient import TestClient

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
    }
