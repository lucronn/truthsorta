"""Conservative persistent call accounting; never bypass quota with another key."""
from contextlib import contextmanager
from contextvars import ContextVar
from datetime import datetime, timedelta
import math
import time
import uuid
from zoneinfo import ZoneInfo

from .cache import ResultCache
from .errors import ServiceError
from .settings import get_review_settings, get_settings


_second_reader = ContextVar("second_reader", default=False)


@contextmanager
def second_reader_capacity():
    token = _second_reader.set(True)
    try:
        yield
    finally:
        _second_reader.reset(token)


class QuotaError(ServiceError):
    def __init__(self, code, seconds):
        super().__init__(code)
        self.retry_after = max(1, math.ceil(seconds))


OPENAI_QUOTA_CODES = {
    "review_quota_exhausted": "review_openai_quota_exhausted",
    "review_rate_limited": "review_openai_rate_limited",
}
QUOTA_CODES = set(OPENAI_QUOTA_CODES) | set(OPENAI_QUOTA_CODES.values())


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
            db.execute("""CREATE TABLE IF NOT EXISTS review_tokens (
                token_id TEXT PRIMARY KEY, scope TEXT NOT NULL, at REAL NOT NULL, tokens INTEGER NOT NULL)""")
            db.execute("CREATE INDEX IF NOT EXISTS review_token_time ON review_tokens(scope,at)")
            db.execute("""CREATE TABLE IF NOT EXISTS review_cooldown (
                scope TEXT PRIMARY KEY, until REAL NOT NULL, code TEXT NOT NULL)""")

    @property
    def scope(self):
        cfg = self.cfg
        return cfg.provider if cfg.provider in {"openrouter_free", "groq_free", "openai_fallback"} else cfg.provider + ":" + cfg.model

    def _check(self, db, now, tokens=0):
        start, end = day_window(now, self.cfg)
        cfg = self.cfg
        row = db.execute("SELECT until,code FROM review_cooldown WHERE scope=?", (self.scope,)).fetchone()
        if row and row[0] > now:
            raise QuotaError(row[1], row[0] - now)
        if cfg.daily_requests:
            count = db.execute("SELECT count(*) FROM review_calls WHERE scope=? AND at>=?", (self.scope, start)).fetchone()[0]
            if count >= cfg.daily_requests:
                raise QuotaError("review_quota_exhausted", end - now)
        minute = db.execute("SELECT at FROM review_calls WHERE scope=? AND at>? ORDER BY at", (self.scope, now - 60)).fetchall()
        if len(minute) >= cfg.requests_per_minute:
            raise QuotaError("review_rate_limited", minute[0][0] + 60 - now)
        # Under sustained load let a waiting reader use one of the existing
        # OpenAI slots. The total minute/day allowances still apply to everyone.
        if (self.scope == "openai_fallback" and not _second_reader.get() and cfg.requests_per_minute > 1
                and len(minute) == cfg.requests_per_minute - 1
                and db.execute("SELECT 1 FROM sqlite_schema WHERE name='second_analysis_jobs'").fetchone()
                and db.execute("""SELECT 1 FROM second_analysis_jobs WHERE priority=1 AND attempts<3
                    AND ready_at<=? LIMIT 1""", (now + 2,)).fetchone()):
            raise QuotaError("review_rate_limited", 2)
        if cfg.tokens_per_day:
            used = db.execute("SELECT coalesce(sum(tokens),0) FROM review_tokens WHERE scope=? AND at>=?", (self.scope, start)).fetchone()[0]
            if used + max(1, tokens) > cfg.tokens_per_day:
                raise QuotaError("review_quota_exhausted", end - now)
        if cfg.tokens_per_minute:
            used = db.execute("SELECT coalesce(sum(tokens),0) FROM review_tokens WHERE scope=? AND at>?", (self.scope, now - 60)).fetchone()[0]
            if used + max(1, tokens) > cfg.tokens_per_minute:
                raise QuotaError("review_rate_limited", minute[-1][0] + 60 - now if minute else 60)
        return start

    def check(self):
        with self._connection() as db:
            self._check(db, time.time())

    def reserve(self, tokens=0):
        now = time.time()
        with self._connection(write=True) as db:
            start = self._check(db, now, tokens)
            db.execute("INSERT INTO review_calls(scope,at) VALUES(?,?)", (self.scope, now))
            reservation = uuid.uuid4().hex if tokens else None
            if reservation:
                db.execute("INSERT INTO review_tokens VALUES(?,?,?,?)", (reservation, self.scope, now, tokens))
            db.execute("DELETE FROM review_calls WHERE at<?", (start - 86400,))
            db.execute("DELETE FROM review_tokens WHERE at<?", (start - 86400,))
            return reservation

    def settle(self, reservation, tokens):
        if reservation is None or type(tokens) is not int or not 1 <= tokens <= 147456:
            return
        with self._connection(write=True) as db:
            db.execute("UPDATE review_tokens SET tokens=? WHERE token_id=? AND scope=?",
                       (tokens, reservation, self.scope))

    def block(self, seconds=60, *, daily=False, reset_after=None):
        now = time.time()
        until = day_window(now, self.cfg)[1] if daily else now + max(1, min(seconds, 86400))
        if reset_after is not None:
            until = now + max(1, min(reset_after, 86400))
        code = "review_quota_exhausted" if daily else "review_rate_limited"
        with self._connection(write=True) as db:
            db.execute("""INSERT INTO review_cooldown VALUES(?,?,?) ON CONFLICT(scope) DO UPDATE SET
                until=max(until,excluded.until),
                code=CASE WHEN excluded.until>=until THEN excluded.code ELSE code END""", (self.scope, until, code))
            until, code = db.execute("SELECT until,code FROM review_cooldown WHERE scope=?", (self.scope,)).fetchone()
        return QuotaError(code, until - now)
