import time
from collections import OrderedDict
from collections.abc import Callable
from typing import Any

from app.cache.base import Cache, CacheEntry


class MemoryCache(Cache):
    """Per-process LRU cache with a fresh window followed by a stale window.

    Values are stored by reference, so callers must not mutate them.
    """

    # shortcut: bounded by entry count, not bytes; add a size bound if payloads strain memory.
    def __init__(
        self, max_entries: int = 5000, clock: Callable[[], float] = time.monotonic
    ) -> None:
        if max_entries < 1:
            raise ValueError("max_entries must be at least 1")
        self.max_entries = max_entries
        self._clock = clock
        # key -> (value, fresh_until, stale_until)
        self._entries: OrderedDict[str, tuple[Any, float, float]] = OrderedDict()

    async def get(self, key: str) -> CacheEntry | None:
        entry = self._entries.get(key)
        if entry is None:
            return None
        value, fresh_until, stale_until = entry
        now = self._clock()
        if now >= stale_until:
            del self._entries[key]
            return None
        self._entries.move_to_end(key)
        fresh_for_s = int(fresh_until - now) if now < fresh_until else 0
        return CacheEntry(value, fresh=now < fresh_until, fresh_for_s=fresh_for_s)

    async def set(self, key: str, value: Any, ttl_s: int, stale_ttl_s: int) -> None:
        fresh_until = self._clock() + ttl_s
        self._entries[key] = (value, fresh_until, fresh_until + stale_ttl_s)
        self._entries.move_to_end(key)
        if len(self._entries) > self.max_entries:
            self._entries.popitem(last=False)
