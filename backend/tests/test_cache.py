import pytest

from app.cache.base import CacheEntry, cell_key, round_coord
from app.cache.memory import MemoryCache


class FakeClock:
    def __init__(self) -> None:
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now


def test_round_coord_grid() -> None:
    assert round_coord(13.0827) == 13.1
    assert round_coord(80.2707) == 80.3
    assert round_coord(0.1 + 0.2) == 0.3


def test_round_coord_poles_and_dateline() -> None:
    for value in (90.0, -90.0, 180.0, -180.0):
        assert round_coord(value) == value
    assert round_coord(89.96) == 90.0
    assert round_coord(-179.96) == -180.0
    assert str(round_coord(-0.04)) == "0.0"
    assert str(round_coord(-0.0)) == "0.0"


def test_cell_key_stable_for_nearby_points() -> None:
    assert cell_key(13.0827, 80.2707, "forecast") == cell_key(13.11, 80.29, "forecast")
    assert cell_key(13.1, 80.3, "forecast") != cell_key(13.2, 80.3, "forecast")


def test_cell_key_same_for_signed_zero_and_dateline() -> None:
    assert cell_key(-0.0, -0.04, "forecast") == cell_key(0.0, 0.0, "forecast")
    assert cell_key(10.0, -180.0, "forecast") == cell_key(10.0, 180.0, "forecast")
    assert cell_key(10.0, -179.96, "forecast") == cell_key(10.0, 179.96, "forecast")


def test_cell_key_holds_only_rounded_values_and_kind() -> None:
    assert cell_key(13.0827, 80.2707, "forecast") == "forecast:13.1:80.3"
    assert cell_key(0.1 + 0.2, -(0.1 + 0.2), "forecast") == "forecast:0.3:-0.3"
    assert cell_key(13.1, 80.3, "forecast") != cell_key(13.1, 80.3, "air")


async def test_get_returns_fresh_then_stale_then_none() -> None:
    clock = FakeClock()
    cache = MemoryCache(clock=clock)
    start = clock.now
    await cache.set("k", {"t": 1}, ttl_s=10, stale_ttl_s=20)

    for age, fresh in ((0, True), (9.9, True), (10, False), (29.9, False)):
        clock.now = start + age
        assert await cache.get("k") == CacheEntry({"t": 1}, fresh), age

    clock.now = start + 30
    assert await cache.get("k") is None
    assert await cache.get("missing") is None


async def test_lru_evicts_least_recently_used() -> None:
    cache = MemoryCache(max_entries=2)
    await cache.set("a", 1, 60, 60)
    await cache.set("b", 2, 60, 60)
    await cache.get("a")  # "b" is now the oldest
    await cache.set("c", 3, 60, 60)

    assert await cache.get("b") is None
    assert await cache.get("a") is not None
    assert await cache.get("c") is not None


async def test_overwrite_refreshes_recency_without_eviction() -> None:
    cache = MemoryCache(max_entries=2)
    await cache.set("a", 1, 60, 60)
    await cache.set("b", 2, 60, 60)
    await cache.set("a", 10, 60, 60)
    assert await cache.get("b") is not None
    await cache.get("a")
    await cache.set("c", 3, 60, 60)

    assert await cache.get("b") is None
    assert await cache.get("a") == CacheEntry(10, True)


def test_default_max_entries() -> None:
    assert MemoryCache().max_entries == 5000


@pytest.mark.parametrize("max_entries", [0, -1])
def test_rejects_non_positive_max_entries(max_entries: int) -> None:
    with pytest.raises(ValueError):
        MemoryCache(max_entries=max_entries)
