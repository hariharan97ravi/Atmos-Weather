import math
import time
from collections import deque
from collections.abc import Callable

_DAY_S = 86400


def _threshold(limit: int, soft_ratio: float) -> int:
    # Rounding first stops float noise (100 * 0.07 > 7) allowing an extra call.
    return math.ceil(round(limit * soft_ratio, 6))


class _Window:
    """Weighted calls made in the last `window_s` seconds."""

    def __init__(self, threshold: int, window_s: int) -> None:
        self._threshold = threshold
        self._window_s = window_s
        self._calls: deque[tuple[float, float]] = deque()  # (expiry, cost)
        self._total = 0.0

    def add(self, cost: float, now: float) -> None:
        self._expire(now)
        self._calls.append((now + self._window_s, cost))
        self._total += cost

    def retry_after_s(self, now: float) -> int:
        """0 if another call is allowed."""
        self._expire(now)
        left = self._total
        if round(left, 6) < self._threshold:
            return 0
        wait = 0.0
        for expiry, cost in self._calls:
            left -= cost
            wait = expiry - now
            if round(left, 6) < self._threshold:
                break
        return max(1, min(self._window_s, math.ceil(wait)))

    def _expire(self, now: float) -> None:
        while self._calls and self._calls[0][0] <= now:
            self._total -= self._calls.popleft()[1]
        if not self._calls:
            self._total = 0.0  # drops accumulated float error


class UpstreamBudget:
    """Per-process count of upstream calls: per UTC day and, optionally, in the
    last minute and hour. Each limit blocks at `soft_ratio` of its value.

    Calls are weighted, because the provider counts a large request as several.

    `clock` returns Unix epoch seconds (UTC), like `time.time`. A monotonic clock
    would put the midnight reset at the wrong moment. `window_clock` times the
    minute and hour windows and must never go backwards.
    """

    # shortcut: lost on restart and not shared between instances; move to Redis
    # before running more than one instance.
    def __init__(
        self,
        limit: int,
        soft_ratio: float,
        clock: Callable[[], float] = time.time,
        *,
        minute_limit: int | None = None,
        hour_limit: int | None = None,
        window_clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._threshold = _threshold(limit, soft_ratio)
        self._clock = clock
        self._window_clock = window_clock
        self._windows = [
            _Window(_threshold(window_limit, soft_ratio), window_s)
            for window_limit, window_s in ((minute_limit, 60), (hour_limit, 3600))
            if window_limit is not None
        ]
        self._day = 0
        self._count = 0.0

    def _roll_over(self) -> None:
        day = int(self._clock() // _DAY_S)
        # ">" so a wall clock stepping backwards never clears the count.
        if day > self._day:
            self._day = day
            self._count = 0.0

    def record(self, cost: float = 1.0) -> None:
        if not math.isfinite(cost) or cost <= 0:
            raise ValueError("cost must be a positive finite number")
        self._roll_over()
        self._count += cost
        now = self._window_clock()
        for window in self._windows:
            window.add(cost, now)

    def retry_after_s(self) -> int:
        """Seconds until every limit allows a call again; 0 if one is allowed now."""
        self._roll_over()
        now = self._window_clock()
        waits = [window.retry_after_s(now) for window in self._windows]
        # Rounding stops float noise in the sum allowing an extra call.
        if round(self._count, 6) >= self._threshold:
            midnight = (self._day + 1) * _DAY_S
            waits.append(max(1, math.ceil(midnight - self._clock())))
        return max(waits, default=0)

    def allow(self) -> bool:
        return self.retry_after_s() == 0
