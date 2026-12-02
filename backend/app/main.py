from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

import httpx
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.cache.memory import MemoryCache
from app.config import Settings
from app.exceptions import UnhandledErrorMiddleware, register_exception_handlers
from app.limits.budget import UpstreamBudget
from app.limits.ratelimit import DistinctCellsLimiter, SlidingWindowLimiter
from app.observability.logging import RequestLoggingMiddleware, configure_logging
from app.observability.sentry import init_sentry
from app.recovery.maintenance import MaintenanceMiddleware
from app.routers import health, places, weather
from app.security.headers import SecurityHeadersMiddleware
from app.security.origin import OriginLockMiddleware
from app.security.size import RequestSizeLimitMiddleware
from app.services.openmeteo import TIMEOUT_S, OpenMeteoClient
from app.services.weather_service import WeatherService

SEARCH_CACHE_ENTRIES = 1000
DOCS_PATHS = ("/docs", "/docs/oauth2-redirect", "/redoc")


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    try:
        yield
    finally:
        await app.state.http.aclose()


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or Settings()
    configure_logging()
    init_sentry(settings)
    production = settings.app_env == "production"
    if production and not settings.origin_secret:
        raise RuntimeError(
            "ORIGIN_SECRET must be set when APP_ENV is production: "
            "without it the origin accepts direct requests"
        )
    app = FastAPI(
        title="Atmos API",
        lifespan=lifespan,
        docs_url=None if production else "/docs",
        redoc_url=None if production else "/redoc",
        openapi_url=None if production else "/openapi.json",
    )

    # Per app, not module globals. The client opens no connection until first use.
    state = app.state
    state.settings = settings
    state.http = httpx.AsyncClient(timeout=TIMEOUT_S)
    state.budget = UpstreamBudget(
        settings.upstream_daily_limit,
        settings.upstream_soft_ratio,
        minute_limit=settings.upstream_minute_limit,
        hour_limit=settings.upstream_hour_limit,
    )
    # No soft ratio: this is our own cap on search's share of the daily budget.
    state.search_budget = UpstreamBudget(settings.search_daily_budget, 1.0)
    state.request_limiter = SlidingWindowLimiter(settings.rate_limit_per_min, 60)
    state.search_limiter = SlidingWindowLimiter(settings.search_limit_per_min, 60)
    state.cells_limiter = DistinctCellsLimiter(settings.distinct_cells_per_hour, 3600)
    state.weather_service = WeatherService(
        OpenMeteoClient(
            state.http,
            state.budget,
            state.search_budget,
            forecast_url=settings.upstream_forecast_url,
            air_quality_url=settings.upstream_air_quality_url,
            search_url=settings.upstream_search_url,
        ),
        MemoryCache(),
        MemoryCache(max_entries=SEARCH_CACHE_ENTRIES),
        state.budget,
        state.search_budget,
        settings,
    )

    register_exception_handlers(app)
    # Each one added wraps those before it, so this list runs innermost first.
    app.add_middleware(UnhandledErrorMiddleware)
    # Just inside the origin lock; MaintenanceMiddleware says why.
    app.add_middleware(MaintenanceMiddleware, enabled=settings.maintenance_mode)
    app.add_middleware(OriginLockMiddleware, secret=settings.origin_secret)
    app.add_middleware(RequestSizeLimitMiddleware)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.allowed_origins,
        allow_methods=["GET"],
        expose_headers=["Retry-After"],
    )
    app.add_middleware(
        SecurityHeadersMiddleware, docs_paths=() if production else DOCS_PATHS
    )
    app.add_middleware(RequestLoggingMiddleware)
    app.include_router(health.router)
    app.include_router(weather.router)
    app.include_router(places.router)
    return app


app = create_app()
