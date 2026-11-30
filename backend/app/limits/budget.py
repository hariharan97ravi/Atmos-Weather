import math
import time
from collections.abc import Callable

_DAY_S = 86400


class UpstreamBudget:
    """Per-process count of upstream calls in the current UTC day.

    `clock` returns Unix epoch seconds (UTC), like `time.time`. A monotonic clock
    would put the midnight reset at the wrong moment.
    """

    # shortcut: lost on restart and not shared between instances; move to Redis
    # before running more than one instance.
    def __init__(
        self, limit: int, soft_ratio: float, clock: Callable[[], float] = time.time
    ) -> None:
        # Rounding first stops float noise (100 * 0.07 > 7) allowing an extra call.
        self._threshold = math.ceil(round(limit * soft_ratio, 6))
        self._clock = clock
        self._day = 0
        self._count = 0

    def _roll_over(self) -> None:
        day = int(self._clock() // _DAY_S)
        # ">" so a wall clock stepping backwards never clears the count.
        if day > self._day:
            self._day = day
            self._count = 0

    def record(self) -> None:
        self._roll_over()
        self._count += 1

    def allow(self) -> bool:
        self._roll_over()
        return self._count < self._threshold
