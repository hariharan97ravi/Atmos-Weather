from dataclasses import dataclass
from typing import Any, Protocol


def round_coord(value: float) -> float:
    """Snap a coordinate to the nearest 0.1 degree."""
    # Adding 0.0 turns -0.0 into 0.0.
    return round(value, 1) + 0.0


def cell_key(lat: float, lon: float, kind: str) -> str:
    """Cache key for a grid cell. Holds rounded values only, never precise ones."""
    cell_lon = round_coord(lon)
    if cell_lon == -180.0:  # same meridian as 180
        cell_lon = 180.0
    return f"{kind}:{round_coord(lat):.1f}:{cell_lon:.1f}"


@dataclass(frozen=True)
class CacheEntry:
    value: Any
    fresh: bool
    # Whole seconds of freshness left, rounded down; 0 once stale.
    fresh_for_s: int


class Cache(Protocol):
    async def get(self, key: str) -> CacheEntry | None: ...

    async def set(self, key: str, value: Any, ttl_s: int, stale_ttl_s: int) -> None: ...
