from datetime import UTC, datetime

import pytest

from app.limits.budget import UpstreamBudget
from app.limits.ratelimit import DistinctCellsLimiter, LimitResult, SlidingWindowLimiter


class FakeClock:
    def __init__(self, now: float = 1000.0) -> None:
        self.now = now

    def __call__(self) -> float:
        return self.now


def utc(day: int, hour: int, minute: int = 0, second: int = 0) -> float:
    return datetime(2026, 3, day, hour, minute, second, tzinfo=UTC).timestamp()


def record(budget: UpstreamBudget, times: int) -> None:
    for _ in range(times):
        budget.record()


def test_budget_blocks_at_80_percent() -> None:
    budget = UpstreamBudget(10000, 0.8, FakeClock(utc(1, 12)))
    record(budget, 7999)
    assert budget.allow()
    budget.record()
    assert not budget.allow()


def test_budget_resets_at_utc_midnight() -> None:
    clock = FakeClock(utc(1, 0, 0, 1))
    budget = UpstreamBudget(10, 0.8, clock)
    record(budget, 8)
    clock.now = utc(1, 23, 59, 59)
    assert not budget.allow()
    clock.now = utc(2, 0)
    assert budget.allow()
    record(budget, 7)
    assert budget.allow()
    budget.record()
    assert not budget.allow()


def test_budget_record_after_midnight_counts_toward_new_day() -> None:
    clock = FakeClock(utc(1, 23, 59))
    budget = UpstreamBudget(2, 1.0, clock)
    record(budget, 2)
    clock.now = utc(2, 0)
    record(budget, 2)  # first call after midnight is record(), not allow()
    assert not budget.allow()


def test_budget_threshold_ignores_float_noise() -> None:
    # 100 * 0.07 == 7.000000000000001
    budget = UpstreamBudget(100, 0.07, FakeClock())
    record(budget, 7)
    assert not budget.allow()


def test_sliding_window_blocks_61st_request() -> None:
    clock = FakeClock()
    limiter = SlidingWindowLimiter(60, 60, clock)
    for _ in range(60):
        assert limiter.check("a") == LimitResult(True, 0)
    assert limiter.check("a") == LimitResult(False, 60)


def test_sliding_window_isolates_ips() -> None:
    limiter = SlidingWindowLimiter(60, 60, FakeClock())
    for _ in range(61):
        limiter.check("a")
    assert limiter.check("b").allowed


def test_sliding_window_retry_after_is_whole_and_sufficient() -> None:
    clock = FakeClock()
    limiter = SlidingWindowLimiter(2, 60, clock)
    limiter.check("a")
    clock.now += 30
    limiter.check("a")
    clock.now += 29.5
    assert limiter.check("a") == LimitResult(False, 1)
    clock.now += 1
    assert limiter.check("a").allowed
    # Only the oldest slot has freed; the next one is 29.5s away.
    assert limiter.check("a") == LimitResult(False, 30)
    clock.now += 30
    assert limiter.check("a").allowed


def test_sliding_window_does_not_count_rejected_calls() -> None:
    clock = FakeClock()
    limiter = SlidingWindowLimiter(1, 60, clock)
    limiter.check("a")
    for _ in range(59):
        clock.now += 1
        assert not limiter.check("a").allowed
    clock.now += 1
    assert limiter.check("a").allowed


def test_retry_after_never_exceeds_window_on_fractional_clock() -> None:
    for i in range(2000):
        clock = FakeClock(100.0 + i * 0.0137)
        limiter = SlidingWindowLimiter(1, 60, clock)
        limiter.check("a")
        assert limiter.check("a") == LimitResult(False, 60)
        clock.now += 60
        assert limiter.check("a").allowed


def test_distinct_cells_blocks_31st_new_cell_but_allows_repeat_cell() -> None:
    limiter = DistinctCellsLimiter(30, 3600, FakeClock())
    for i in range(30):
        assert limiter.check("a", f"cell{i}") == LimitResult(True, 0)
    assert limiter.check("a", "cell30") == LimitResult(False, 3600)
    assert limiter.check("a", "cell0") == LimitResult(True, 0)
    assert limiter.check("b", "cell30").allowed


def test_distinct_cells_repeat_keeps_cell_inside_window() -> None:
    clock = FakeClock()
    limiter = DistinctCellsLimiter(2, 100, clock)
    limiter.check("a", "x")
    clock.now += 10
    limiter.check("a", "y")
    clock.now += 80
    limiter.check("a", "x")  # x now outlives y
    assert limiter.check("a", "z") == LimitResult(False, 20)
    clock.now += 20
    assert limiter.check("a", "z").allowed
    assert limiter.check("a", "x").allowed
    assert not limiter.check("a", "y").allowed


def test_distinct_cells_does_not_record_rejected_cells() -> None:
    clock = FakeClock()
    limiter = DistinctCellsLimiter(1, 100, clock)
    limiter.check("a", "x")
    clock.now += 99
    assert not limiter.check("a", "y").allowed
    clock.now += 1
    assert limiter.check("a", "z").allowed


def test_idle_keys_are_evicted() -> None:
    clock = FakeClock()
    window = SlidingWindowLimiter(5, 60, clock)
    cells = DistinctCellsLimiter(5, 60, clock)
    for i in range(100):
        window.check(f"ip{i}")
        cells.check(f"ip{i}", "x")
    clock.now += 60
    window.check("new")
    cells.check("new", "x")
    assert len(window) == 1
    assert len(cells) == 1


def test_active_keys_are_capped_dropping_least_recently_recorded() -> None:
    clock = FakeClock()
    window = SlidingWindowLimiter(2, 60, clock, max_keys=3)
    cells = DistinctCellsLimiter(1, 60, clock, max_keys=3)
    for key in ["a", "b", "c", "a", "d"]:  # "a" is refreshed, so "b" is oldest
        window.check(key)
        cells.check(key, "x")
    assert len(window) == 3
    assert len(cells) == 3
    assert not window.check("a").allowed
    assert not cells.check("a", "y").allowed
    assert cells.check("b", "y").allowed  # "b" was forgotten


@pytest.mark.parametrize("cls", [SlidingWindowLimiter, DistinctCellsLimiter])
@pytest.mark.parametrize("args", [(0, 60, 10), (1, 0, 10), (1, 60, 0)])
def test_limiters_reject_non_positive_config(
    cls: type[SlidingWindowLimiter] | type[DistinctCellsLimiter],
    args: tuple[int, int, int],
) -> None:
    max_count, window_s, max_keys = args
    with pytest.raises(ValueError):
        cls(max_count, window_s, FakeClock(), max_keys=max_keys)


def test_budget_sums_fractional_costs() -> None:
    budget = UpstreamBudget(limit=10_000, soft_ratio=0.8, clock=FakeClock())
    for _ in range(5_332):
        budget.record(1.5)  # 7998
    budget.record(1.5)  # 7999.5
    assert budget.allow()
    budget.record(0.5)  # 8000
    assert not budget.allow()


def test_budget_float_noise_does_not_allow_an_extra_call() -> None:
    budget = UpstreamBudget(limit=1, soft_ratio=1.0, clock=FakeClock())
    for _ in range(10):
        budget.record(0.1)  # sums to 0.9999999999999999
    assert not budget.allow()


@pytest.mark.parametrize("cost", [0.0, -1.0, float("nan"), float("inf")])
def test_budget_rejects_invalid_cost(cost: float) -> None:
    budget = UpstreamBudget(limit=1, soft_ratio=1.0, clock=FakeClock())
    with pytest.raises(ValueError):
        budget.record(cost)
    assert budget.allow()


def windowed(window: FakeClock, **limits: int) -> UpstreamBudget:
    return UpstreamBudget(
        10_000, 0.8, FakeClock(utc(1, 12)), window_clock=window, **limits
    )


def test_budget_blocks_at_480_per_minute_with_weighted_cost() -> None:
    clock = FakeClock()
    budget = windowed(clock, minute_limit=600, hour_limit=5000)
    budget.record(479)
    assert budget.allow()
    assert budget.retry_after_s() == 0
    budget.record(1)
    assert not budget.allow()
    assert budget.retry_after_s() == 60
    clock.now += 59.5
    assert not budget.allow()
    assert budget.retry_after_s() == 1
    clock.now += 0.5
    assert budget.allow()


def test_budget_minute_window_slides() -> None:
    clock = FakeClock()
    budget = windowed(clock, minute_limit=10)  # blocks at 8
    budget.record(5)
    clock.now += 30
    budget.record(5)
    assert budget.retry_after_s() == 30
    clock.now += 30
    assert budget.allow()  # only the second 5 is left


def test_budget_retry_after_waits_until_enough_cost_expires() -> None:
    clock = FakeClock()
    budget = windowed(clock, minute_limit=10)
    budget.record(1)
    clock.now += 10
    budget.record(8)
    # dropping the first call still leaves 8, so the second must expire too
    assert budget.retry_after_s() == 60


def test_budget_blocks_at_4000_per_hour() -> None:
    clock = FakeClock()
    budget = windowed(clock, minute_limit=600, hour_limit=5000)
    for _ in range(10):
        budget.record(400)
        clock.now += 61
    assert not budget.allow()
    assert budget.retry_after_s() == 3600 - 610
    clock.now += 3600 - 610
    assert budget.allow()


def test_budget_daily_block_reports_seconds_to_utc_midnight() -> None:
    clock = FakeClock(utc(1, 23, 0))
    budget = UpstreamBudget(
        10, 0.8, clock, minute_limit=600, hour_limit=5000, window_clock=FakeClock()
    )
    budget.record(8)
    assert budget.retry_after_s() == 3600
    clock.now = utc(1, 23, 59, 59) + 0.5
    assert budget.retry_after_s() == 1
    clock.now = utc(2, 0)
    assert budget.retry_after_s() == 0


def test_budget_daily_count_survives_window_expiry() -> None:
    clock = FakeClock()
    budget = UpstreamBudget(
        10, 0.8, FakeClock(utc(1, 12)), minute_limit=600, window_clock=clock
    )
    budget.record(8)
    clock.now += 7200
    assert not budget.allow()


def test_budget_zero_window_limit_blocks_from_the_start() -> None:
    assert not windowed(FakeClock(), minute_limit=0).allow()
