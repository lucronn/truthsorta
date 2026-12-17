"""Keep the last completed Hall of Claims ranking available while a new one builds."""
from __future__ import annotations

import asyncio
from collections.abc import Awaitable, Callable
import logging
import time

from .errors import ServiceError
from .rankings import Rankings


class RankingSnapshot:
    refresh_interval = 180

    def __init__(self, build: Callable[[], Awaitable[Rankings]]):
        self.build = build
        self.current: Rankings | None = None
        self.previous: Rankings | None = None
        self.updated_at = 0.0
        self.lock = asyncio.Lock()

    async def read(self, *, refresh: bool = False) -> Rankings:
        # The refresh button can share a result completed in the last five seconds.
        # Ordinary reads can use the last complete snapshot through one missed update.
        cutoff = time.monotonic() - (5 if refresh else 2 * self.refresh_interval)
        if self.current is not None and self.updated_at >= cutoff:
            return self.current
        async with self.lock:
            if self.current is None or self.updated_at < cutoff:
                updated = await self.build()
                self.previous, self.current = self.current, updated
                self.updated_at = time.monotonic()
            return self.current

    async def commenter_page(self, cursor: str) -> bytes:
        # Continue reading through a concurrent refresh, including one reordering.
        current = self.current or await self.read()
        page = current.commenter_page(cursor)
        if page is None and self.previous is not None:
            page = self.previous.commenter_page(cursor)
        if page is None:
            raise ServiceError("rankings_changed")
        return page

    async def maintain(self):
        while True:
            try:
                await self.read(refresh=True)
            except Exception as exc:
                logging.getLogger(__name__).warning("Ranking update failed (%s)", type(exc).__name__)
                await asyncio.sleep(30)
            else:
                await asyncio.sleep(self.refresh_interval)
