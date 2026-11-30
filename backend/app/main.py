from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

import httpx
from fastapi import FastAPI

from app.cache.memory import MemoryCache
from app.config import Settings
from app.exceptions import register_exception_handlers
from app.limits.budget import UpstreamBudget
from app.limits.ratelimit import DistinctCellsLimiter, SlidingWindowLimiter
from app.routers import health, places, weather
from app.services.openmeteo import TIMEOUT_S, OpenMeteoClient
from app.services.weather_service import WeatherService

SEARCH_CACHE_ENTRIES = 1000


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    try:
        yield
    finally:
        await app.state.http.aclose()


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or Settings()
    app = FastAPI(title="Atmos API", lifespan=lifespan)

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
        OpenMeteoClient(state.http, state.budget, state.search_budget),
        MemoryCache(),
        MemoryCache(max_entries=SEARCH_CACHE_ENTRIES),
        state.budget,
        state.search_budget,
        settings,
    )

    register_exception_handlers(app)
    app.include_router(health.router)
    app.include_router(weather.router)
    app.include_router(places.router)
    return app


app = create_app()
