"""Conservative persistent call accounting; never bypass quota with another key."""
from datetime import datetime, timedelta
import math
import time
from zoneinfo import ZoneInfo

from .cache import ResultCache
from .errors import ServiceError
from .settings import get_review_settings, get_settings


class QuotaError(ServiceError):
    def __init__(self, code, seconds):
        super().__init__(code)
        self.retry_after = max(1, math.ceil(seconds))


QUOTA_CODES = {"review_quota_exhausted", "review_rate_limited"}


def quota_backoff(store, key, code):
    """Preserve a stage's persisted retry time when propagating its cooldown."""
    with store._connection() as db:
        row = db.execute("SELECT retry_at FROM jobs WHERE key=?", (key,)).fetchone()
    return QuotaError(code, (row[0] if row else time.time() + 60) - time.time())


def day_window(now, cfg=None):
    zone = "America/Los_Angeles" if (cfg or get_review_settings()).provider == "gemini_free" else "UTC"
    local = datetime.fromtimestamp(now, ZoneInfo(zone))
    midnight = local.replace(hour=0, minute=0, second=0, microsecond=0)
    return midnight.timestamp(), (midnight + timedelta(days=1)).timestamp()


class ReviewQuota(ResultCache):
    def __init__(self, cfg=None):
        self.cfg = cfg or get_review_settings()
        super().__init__(get_settings().cache_path)
        with self._connection(write=True) as db:
            db.execute("CREATE TABLE IF NOT EXISTS review_calls (scope TEXT NOT NULL, at REAL NOT NULL)")
            db.execute("CREATE INDEX IF NOT EXISTS review_call_time ON review_calls(scope,at)")
            db.execute("""CREATE TABLE IF NOT EXISTS review_cooldown (
                scope TEXT PRIMARY KEY, until REAL NOT NULL, code TEXT NOT NULL)""")

    @property
    def scope(self):
        cfg = self.cfg
        return "openrouter_free" if cfg.provider == "openrouter_free" else cfg.provider + ":" + cfg.model

    def _check(self, db, now):
        start, end = day_window(now, self.cfg)
        cfg = self.cfg
        row = db.execute("SELECT until,code FROM review_cooldown WHERE scope=?", (self.scope,)).fetchone()
        if row and row[0] > now:
            raise QuotaError(row[1], row[0] - now)
        count = db.execute("SELECT count(*) FROM review_calls WHERE scope=? AND at>=?", (self.scope, start)).fetchone()[0]
        if count >= cfg.daily_requests:
            raise QuotaError("review_quota_exhausted", end - now)
        minute = db.execute("SELECT at FROM review_calls WHERE scope=? AND at>? ORDER BY at", (self.scope, now - 60)).fetchall()
        if len(minute) >= cfg.requests_per_minute:
            raise QuotaError("review_rate_limited", minute[0][0] + 60 - now)
        return start

    def check(self):
        with self._connection() as db:
            self._check(db, time.time())

    def reserve(self):
        now = time.time()
        with self._connection(write=True) as db:
            start = self._check(db, now)
            db.execute("INSERT INTO review_calls VALUES(?,?)", (self.scope, now))
            db.execute("DELETE FROM review_calls WHERE at<?", (start - 86400,))

    def block(self, seconds=60, *, daily=False):
        now = time.time()
        until = day_window(now, self.cfg)[1] if daily else now + max(1, min(seconds, 86400))
        code = "review_quota_exhausted" if daily else "review_rate_limited"
        with self._connection(write=True) as db:
            db.execute("""INSERT INTO review_cooldown VALUES(?,?,?) ON CONFLICT(scope) DO UPDATE SET
                until=max(until,excluded.until),
                code=CASE WHEN excluded.until>=until THEN excluded.code ELSE code END""", (self.scope, until, code))
            until, code = db.execute("SELECT until,code FROM review_cooldown WHERE scope=?", (self.scope,)).fetchone()
        return QuotaError(code, until - now)
