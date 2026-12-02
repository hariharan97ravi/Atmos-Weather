import pytest
from fastapi import Response

from app.cache.base import CacheEntry, cell_key, round_coord
from app.cache.headers import set_cache_control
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

    for age, fresh, fresh_for_s in (
        (0, True, 10),
        (9.9, True, 0),
        (10, False, 0),
        (29.9, False, 0),
    ):
        clock.now = start + age
        assert await cache.get("k") == CacheEntry({"t": 1}, fresh, fresh_for_s), age

    clock.now = start + 30
    assert await cache.get("k") is None
    assert await cache.get("missing") is None


async def test_lru_evicts_least_recently_used() -> None:
    cache = MemoryCache(max_entries=2, clock=FakeClock())
    await cache.set("a", 1, 60, 60)
    await cache.set("b", 2, 60, 60)
    await cache.get("a")  # "b" is now the oldest
    await cache.set("c", 3, 60, 60)

    assert await cache.get("b") is None
    assert await cache.get("a") is not None
    assert await cache.get("c") is not None


async def test_overwrite_refreshes_recency_without_eviction() -> None:
    cache = MemoryCache(max_entries=2, clock=FakeClock())
    await cache.set("a", 1, 60, 60)
    await cache.set("b", 2, 60, 60)
    await cache.set("a", 10, 60, 60)
    assert await cache.get("b") is not None
    await cache.get("a")
    await cache.set("c", 3, 60, 60)

    assert await cache.get("b") is None
    assert await cache.get("a") == CacheEntry(10, True, 60)


def test_default_max_entries() -> None:
    assert MemoryCache().max_entries == 5000


@pytest.mark.parametrize("max_entries", [0, -1])
def test_rejects_non_positive_max_entries(max_entries: int) -> None:
    with pytest.raises(ValueError):
        MemoryCache(max_entries=max_entries)


async def test_fresh_entry_reports_remaining_freshness() -> None:
    clock = FakeClock()
    cache = MemoryCache(clock=clock)
    await cache.set("k", 1, ttl_s=1800, stale_ttl_s=60)
    clock.now += 1000.4
    entry = await cache.get("k")
    # rounded down, so a downstream cache never keeps it past the TTL
    assert entry == CacheEntry(1, True, 799)


def cache_control(fresh_for_s: int, stale: bool) -> str:
    response = Response()
    set_cache_control(response, fresh_for_s, stale)
    return response.headers["cache-control"]


def directives(header: str) -> dict[str, int]:
    pairs = (part.strip().split("=") for part in header.split(",") if "=" in part)
    return {name: int(value) for name, value in pairs}


async def test_header_uses_remaining_freshness_not_ttl() -> None:
    clock = FakeClock()
    cache = MemoryCache(clock=clock)
    await cache.set("k", 1, ttl_s=1800, stale_ttl_s=86400)
    clock.now += 1000
    entry = await cache.get("k")
    assert entry is not None
    assert cache_control(entry.fresh_for_s, not entry.fresh) == (
        "public, max-age=800, stale-while-revalidate=60"
    )


def test_header_stale_is_60() -> None:
    assert cache_control(0, stale=True) == "public, max-age=60"
    # stale ignores whatever freshness is passed
    assert cache_control(500, stale=True) == "public, max-age=60"


@pytest.mark.parametrize("fresh_for_s", [0, 1, 30, 59, 60, 61, 800, 1800, 86400])
def test_swr_never_exceeds_60(fresh_for_s: int) -> None:
    found = directives(cache_control(fresh_for_s, stale=False))
    assert found["max-age"] == fresh_for_s
    assert found["stale-while-revalidate"] == min(60, fresh_for_s)


@pytest.mark.parametrize("ttl_s", [0, 30, 1800, 86400])
async def test_total_age_never_exceeds_ttl_plus_60(ttl_s: int) -> None:
    """Age when served plus what a browser or CDN may add never passes TTL + 60."""
    clock = FakeClock()
    cache = MemoryCache(clock=clock)
    start = clock.now
    await cache.set("k", 1, ttl_s=ttl_s, stale_ttl_s=60)
    # an answer just fetched gets its full TTL
    found = directives(cache_control(ttl_s, stale=False))
    assert found["max-age"] + found["stale-while-revalidate"] <= ttl_s + 60
    for age in (0, 0.5, 1, 29.9, 59, 61, 999.7, 1799.99, ttl_s - 0.01, ttl_s / 2):
        if not 0 <= age < ttl_s:
            continue
        clock.now = start + age
        entry = await cache.get("k")
        assert entry is not None and entry.fresh
        found = directives(cache_control(entry.fresh_for_s, stale=False))
        total = age + found["max-age"] + found["stale-while-revalidate"]
        assert total <= ttl_s + 60, (ttl_s, age, found)
