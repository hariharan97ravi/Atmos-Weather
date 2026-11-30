"""Serves upstream data through the cache, within the upstream budget.

Order: fresh cache, cooldown and budget check, upstream call, cache set. When a
call is not allowed or fails, an expired entry is served if there is one.
"""

import asyncio
import math
import time
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

from pydantic import TypeAdapter

from app.cache.base import Cache, CacheEntry, cell_key, round_coord
from app.config import Settings
from app.exceptions import BusyError
from app.limits.budget import UpstreamBudget
from app.schemas.weather import AirQualityResponse, PlaceResult, Units, WeatherResponse
from app.services.normalize import (
    normalize_air_quality,
    normalize_forecast,
    normalize_places,
)
from app.services.openmeteo import AIR_QUALITY_FIELDS, OpenMeteoClient, UpstreamError

UPSTREAM_RETRY_S = 60

_PLACES = TypeAdapter(list[PlaceResult])

# Returns a JSON-safe value, or raises UpstreamError.
Fetch = Callable[[], Awaitable[Any]]


@dataclass
class _Upstream:
    """One Open-Meteo host: where its answers are cached, what limits calls to it."""

    cache: Cache
    budgets: tuple[UpstreamBudget, ...]
    down_until: float = 0.0


class WeatherService:
    """Cached values are shared between requests and must never be mutated.

    The `stale` booleans returned here mean an expired entry was served.
    """

    def __init__(
        self,
        client: OpenMeteoClient,
        cache: Cache,
        search_cache: Cache,
        budget: UpstreamBudget,
        search_budget: UpstreamBudget,
        settings: Settings,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._client = client
        self._settings = settings
        self.clock = clock  # times the cooldown; must never go backwards
        self._forecast = _Upstream(cache, (budget,))
        self._air = _Upstream(cache, (budget,))
        # Its own cache and an extra budget: a search flood must not evict
        # forecasts or use up the day's calls.
        self._search = _Upstream(search_cache, (budget, search_budget))
        # One refresh per key at a time; entries are removed when it finishes.
        self._in_flight: dict[str, asyncio.Task[tuple[Any, bool]]] = {}

    async def get_weather(self, lat: float, lon: float, units: str) -> WeatherResponse:
        units = Units(units)
        key = f"{cell_key(lat, lon, 'weather')}:{units}"

        async def fetch() -> Any:
            raw = await self._client.forecast(round_coord(lat), round_coord(lon), units)
            return normalize_forecast(raw, datetime.now(UTC)).model_dump(mode="json")

        value, stale = await self._cached(
            self._forecast, key, self._settings.forecast_ttl_s, fetch
        )
        return WeatherResponse.model_validate(value | {"stale": stale})

    async def get_air_quality(
        self, lat: float, lon: float
    ) -> tuple[AirQualityResponse, bool]:
        async def fetch() -> Any:
            raw = await self._client.air_quality(round_coord(lat), round_coord(lon))
            # Null readings are normal outside coverage; absent ones are not.
            current = raw.get("current")
            if not isinstance(current, dict) or not current.keys() & set(
                AIR_QUALITY_FIELDS
            ):
                raise UpstreamError("air quality: no usable data")
            return normalize_air_quality(raw).model_dump(mode="json")

        value, stale = await self._cached(
            self._air,
            cell_key(lat, lon, "air"),
            self._settings.air_quality_ttl_s,
            fetch,
        )
        return AirQualityResponse.model_validate(value), stale

    async def search_places(self, q: str) -> tuple[list[PlaceResult], bool]:
        """`q` must already be stripped and length-checked."""

        async def fetch() -> Any:
            raw = await self._client.search(q)
            places = normalize_places(raw)
            # No "results" means no match. An error body, or results of which
            # none can be read, must not replace cached places.
            if not places and (raw.get("error") or raw.get("results", []) != []):
                raise UpstreamError("search: no usable data")
            return _PLACES.dump_python(places, mode="json")

        value, stale = await self._cached(
            self._search,
            f"search:{q.casefold()}",
            self._settings.search_ttl_s,
            fetch,
        )
        return _PLACES.validate_python(value), stale

    async def _cached(
        self, upstream: _Upstream, key: str, ttl_s: int, fetch: Fetch
    ) -> tuple[Any, bool]:
        entry = await upstream.cache.get(key)
        if entry is not None and entry.fresh:
            return entry.value, False
        task = self._in_flight.get(key)
        if task is None:
            task = asyncio.create_task(
                self._refresh(upstream, key, ttl_s, fetch, entry)
            )
            self._in_flight[key] = task
            task.add_done_callback(lambda done: self._finished(key, done))
        # Shielded: one cancelled request must not cancel the others' refresh.
        return await asyncio.shield(task)

    def _finished(self, key: str, task: asyncio.Task[tuple[Any, bool]]) -> None:
        del self._in_flight[key]
        if not task.cancelled():
            task.exception()  # marked as seen even if every waiter was cancelled

    async def _refresh(
        self,
        upstream: _Upstream,
        key: str,
        ttl_s: int,
        fetch: Fetch,
        entry: CacheEntry | None,
    ) -> tuple[Any, bool]:
        # The client records the cost before its first await, so concurrent
        # refreshes cannot all pass this check on the same remaining budget.
        retry_after = max(
            math.ceil(upstream.down_until - self.clock()),
            *(budget.retry_after_s() for budget in upstream.budgets),
        )
        if retry_after <= 0:
            try:
                value = await fetch()
            except UpstreamError as error:
                if error.outage:
                    cooldown_s = self._settings.upstream_cooldown_s
                    upstream.down_until = self.clock() + cooldown_s
                retry_after = UPSTREAM_RETRY_S
            else:
                await upstream.cache.set(key, value, ttl_s, self._settings.stale_ttl_s)
                return value, False
        if entry is None:
            raise BusyError(retry_after)
        return entry.value, True
