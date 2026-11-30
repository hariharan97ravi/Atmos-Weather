"""Per-process sliding-window limiters.

Every `clock` here returns seconds from an arbitrary origin and must never go
backwards, like `time.monotonic`: eviction relies on that ordering.

Memory is bounded two ways: keys whose entries have all expired are dropped, and
at most `max_keys` keys are tracked. When full, the key that least recently had a
call counted is forgotten, so it starts again with a fresh allowance. This fails
open on purpose: refusing unknown keys would let an IP-rotating attacker lock out
every new visitor, and the upstream budget still caps the total cost.
"""

import math
import time
from collections import OrderedDict, deque
from collections.abc import Callable
from dataclasses import dataclass
from typing import Generic, TypeVar

# shortcut: state is lost on restart and not shared between instances; move to
# Redis before running more than one instance.
DEFAULT_MAX_KEYS = 20_000

T = TypeVar("T")


@dataclass(frozen=True)
class LimitResult:
    allowed: bool
    retry_after_s: int  # 0 when allowed, otherwise >= 1


class _KeyStore(Generic[T]):
    """Per-key state, ordered by when each key last had a call counted."""

    def __init__(
        self,
        max_count: int,
        window_s: int,
        max_keys: int,
        last_expiry: Callable[[T], float],
    ) -> None:
        if min(max_count, window_s, max_keys) < 1:
            raise ValueError("limit, window_s and max_keys must be at least 1")
        self._max_keys = max_keys
        self._last_expiry = last_expiry
        self._states: OrderedDict[str, T] = OrderedDict()

    def __len__(self) -> int:
        return len(self._states)

    def get(self, key: str, now: float) -> T | None:
        # All keys share one window, so idle keys are always at the front.
        while self._states:
            oldest = next(iter(self._states.values()))
            if self._last_expiry(oldest) > now:
                break
            self._states.popitem(last=False)
        return self._states.get(key)

    def put(self, key: str, state: T) -> None:
        """Call only after counting a call against `state`."""
        self._states[key] = state
        self._states.move_to_end(key)
        if len(self._states) > self._max_keys:
            self._states.popitem(last=False)


def _rejected(expiry: float, now: float, window_s: int) -> LimitResult:
    # The clamp absorbs float noise such as (now + 60) - now > 60.
    return LimitResult(False, max(1, min(window_s, math.ceil(expiry - now))))


class SlidingWindowLimiter:
    """At most `max_calls` allowed calls per key in any `window_s` seconds.

    Rejected calls are not counted. See the module docstring for `clock`.
    """

    def __init__(
        self,
        max_calls: int,
        window_s: int,
        clock: Callable[[], float] = time.monotonic,
        max_keys: int = DEFAULT_MAX_KEYS,
    ) -> None:
        self._max_calls = max_calls
        self._window_s = window_s
        self._clock = clock
        # key -> expiry time of each counted call, oldest first
        self._keys: _KeyStore[deque[float]] = _KeyStore(
            max_calls, window_s, max_keys, lambda calls: calls[-1]
        )

    def __len__(self) -> int:
        """Number of keys currently tracked."""
        return len(self._keys)

    def check(self, key: str, count: bool = True) -> LimitResult:
        """With `count=False`, report whether a call would be allowed."""
        now = self._clock()
        calls = self._keys.get(key, now)
        if calls is None:
            calls = deque()
        while calls and calls[0] <= now:
            calls.popleft()
        if len(calls) >= self._max_calls:
            return _rejected(calls[0], now, self._window_s)
        if count:
            calls.append(now + self._window_s)
            self._keys.put(key, calls)
        return LimitResult(True, 0)


class DistinctCellsLimiter:
    """At most `max_cells` different grid cells per IP in any `window_s` seconds.

    A cell already seen inside the window is always allowed, and seeing it again
    restarts its window. Rejected cells are not recorded. See the module
    docstring for `clock`.
    """

    def __init__(
        self,
        max_cells: int,
        window_s: int,
        clock: Callable[[], float] = time.monotonic,
        max_keys: int = DEFAULT_MAX_KEYS,
    ) -> None:
        self._max_cells = max_cells
        self._window_s = window_s
        self._clock = clock
        # ip -> {cell: expiry time}, least recently seen first
        self._keys: _KeyStore[OrderedDict[str, float]] = _KeyStore(
            max_cells, window_s, max_keys, lambda cells: next(reversed(cells.values()))
        )

    def __len__(self) -> int:
        """Number of IPs currently tracked."""
        return len(self._keys)

    def check(self, ip: str, cell: str) -> LimitResult:
        now = self._clock()
        cells = self._keys.get(ip, now)
        if cells is None:
            cells = OrderedDict()
        while cells and next(iter(cells.values())) <= now:
            cells.popitem(last=False)
        if cell not in cells and len(cells) >= self._max_cells:
            return _rejected(next(iter(cells.values())), now, self._window_s)
        cells[cell] = now + self._window_s
        cells.move_to_end(cell)
        self._keys.put(ip, cells)
        return LimitResult(True, 0)
