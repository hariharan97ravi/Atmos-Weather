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

    Each method returns the payload, whether an expired entry was served
    (`stale`), and the seconds of freshness it has left: the full TTL when just
    fetched, 0 when stale.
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
        self._in_flight: dict[str, asyncio.Task[CacheEntry]] = {}

    async def get_weather(
        self, lat: float, lon: float, units: str
    ) -> tuple[WeatherResponse, bool, int]:
        units = Units(units)
        key = f"{cell_key(lat, lon, 'weather')}:{units}"

        async def fetch() -> Any:
            raw = await self._client.forecast(round_coord(lat), round_coord(lon), units)
            return normalize_forecast(raw, datetime.now(UTC)).model_dump(mode="json")

        entry = await self._cached(
            self._forecast, key, self._settings.forecast_ttl_s, fetch
        )
        stale = not entry.fresh
        weather = WeatherResponse.model_validate(entry.value | {"stale": stale})
        return weather, stale, entry.fresh_for_s

    async def get_air_quality(
        self, lat: float, lon: float
    ) -> tuple[AirQualityResponse, bool, int]:
        async def fetch() -> Any:
            raw = await self._client.air_quality(round_coord(lat), round_coord(lon))
            # Null readings are normal outside coverage; absent ones are not.
            current = raw.get("current")
            if not isinstance(current, dict) or not current.keys() & set(
                AIR_QUALITY_FIELDS
            ):
                raise UpstreamError("air quality: no usable data")
            return normalize_air_quality(raw).model_dump(mode="json")

        entry = await self._cached(
            self._air,
            cell_key(lat, lon, "air"),
            self._settings.air_quality_ttl_s,
            fetch,
        )
        air_quality = AirQualityResponse.model_validate(entry.value)
        return air_quality, not entry.fresh, entry.fresh_for_s

    async def search_places(self, q: str) -> tuple[list[PlaceResult], bool, int]:
        """`q` must already be stripped and length-checked."""

        async def fetch() -> Any:
            raw = await self._client.search(q)
            places = normalize_places(raw)
            # No "results" means no match. An error body, or results of which
            # none can be read, must not replace cached places.
            if not places and (raw.get("error") or raw.get("results", []) != []):
                raise UpstreamError("search: no usable data")
            return _PLACES.dump_python(places, mode="json")

        entry = await self._cached(
            self._search,
            f"search:{q.casefold()}",
            self._settings.search_ttl_s,
            fetch,
        )
        places = _PLACES.validate_python(entry.value)
        return places, not entry.fresh, entry.fresh_for_s

    async def _cached(
        self, upstream: _Upstream, key: str, ttl_s: int, fetch: Fetch
    ) -> CacheEntry:
        entry = await upstream.cache.get(key)
        if entry is not None and entry.fresh:
            return entry
        task = self._in_flight.get(key)
        if task is None:
            task = asyncio.create_task(
                self._refresh(upstream, key, ttl_s, fetch, entry)
            )
            self._in_flight[key] = task
            task.add_done_callback(lambda done: self._finished(key, done))
        # Shielded: one cancelled request must not cancel the others' refresh.
        return await asyncio.shield(task)

    def _finished(self, key: str, task: asyncio.Task[CacheEntry]) -> None:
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
    ) -> CacheEntry:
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
                return CacheEntry(value, fresh=True, fresh_for_s=ttl_s)
        if entry is None:
            raise BusyError(retry_after)
        return CacheEntry(entry.value, fresh=False, fresh_for_s=0)
