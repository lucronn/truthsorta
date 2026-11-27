"""One monotonic work allowance shared by nested operations."""
from __future__ import annotations

import time
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass

from .errors import ServiceError
from .settings import get_settings


@dataclass(frozen=True)
class Deadline:
    expires_at: float

    def remaining(self, cap: float | None = None) -> float:
        remaining = self.expires_at - time.monotonic()
        if remaining <= 0:
            raise ServiceError("deadline_exceeded")
        return min(remaining, cap) if cap is not None else remaining


_current: ContextVar[Deadline | None] = ContextVar("feed_deadline", default=None)


def remaining(cap: float) -> float:
    deadline = _current.get()
    return deadline.remaining(cap) if deadline else cap


@contextmanager
def work_budget(seconds: float | None = None):
    existing = _current.get()
    if existing is not None:
        yield existing
        return
    seconds = get_settings().work_budget if seconds is None else seconds
    deadline = Deadline(time.monotonic() + seconds)
    token = _current.set(deadline)
    try:
        yield deadline
    finally:
        _current.reset(token)


def wait_for_result() -> None:
    time.sleep(remaining(0.025))
