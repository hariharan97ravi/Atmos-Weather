from typing import Self

from pydantic import Field, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """All limits and TTLs; each can be overridden by the matching env var."""

    # A mispasted secret must not reach the startup traceback.
    model_config = SettingsConfigDict(hide_input_in_errors=True)

    app_env: str = "development"

    forecast_ttl_s: int = 1800
    air_quality_ttl_s: int = 1800
    search_ttl_s: int = 86400
    stale_ttl_s: int = 86400

    rate_limit_per_min: int = 60
    search_limit_per_min: int = 20
    distinct_cells_per_hour: int = 30

    upstream_daily_limit: int = 10000
    upstream_soft_ratio: float = 0.8
    upstream_minute_limit: int = 600
    upstream_hour_limit: int = 5000
    upstream_cooldown_s: int = 20
    search_daily_budget: int = 1000

    # Empty means unset. Kept out of repr so that it cannot reach a log.
    origin_secret: str | None = Field(default=None, repr=False)
    allowed_origins: list[str] = ["http://localhost:5173"]

    # Every /api/ request gets a 503 and /ready fails; /health stays up.
    maintenance_mode: bool = False
    # Sentry stays off without it. Kept out of repr like the origin secret.
    sentry_dsn: str | None = Field(default=None, repr=False)

    # Local load tests point these at a mock upstream. Refused in production.
    upstream_forecast_url: str | None = None
    upstream_air_quality_url: str | None = None
    upstream_search_url: str | None = None

    @field_validator("app_env")
    @classmethod
    def _normalize_env(cls, env: str) -> str:
        return env.strip().lower()

    @field_validator(
        "origin_secret",
        "sentry_dsn",
        "upstream_forecast_url",
        "upstream_air_quality_url",
        "upstream_search_url",
    )
    @classmethod
    def _blank_is_none(cls, value: str | None) -> str | None:
        return (value or "").strip() or None

    @field_validator("allowed_origins")
    @classmethod
    def _no_wildcard(cls, origins: list[str]) -> list[str]:
        if any("*" in origin for origin in origins):
            raise ValueError("list each allowed origin exactly; '*' is not allowed")
        return origins

    @model_validator(mode="after")
    def _no_upstream_override_in_production(self) -> Self:
        if self.app_env == "production":
            for name in (
                "upstream_forecast_url",
                "upstream_air_quality_url",
                "upstream_search_url",
            ):
                if getattr(self, name) is not None:
                    # Names the variable, never its value.
                    raise ValueError(f"{name.upper()} must not be set in production")
        return self
