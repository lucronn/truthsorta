"""Durable results and fenced claims shared by workers on one relay host."""
from __future__ import annotations

import hashlib
import json
import os
import sqlite3
import stat
import time
import uuid
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal, TypeVar

from pydantic import BaseModel, ValidationError

from .budget import remaining
from .errors import CacheError, MESSAGES, ServiceError

T = TypeVar("T", bound=BaseModel)
SCHEMA_VERSION = 1


def cache_key(kind: str, configuration: dict, inputs: Any) -> str:
    encoded = json.dumps(
        {"version": 1, "kind": kind, "configuration": configuration, "inputs": inputs},
        sort_keys=True, separators=(",", ":"), ensure_ascii=False, allow_nan=False,
    ).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


@dataclass(frozen=True)
class StoredResult:
    value: BaseModel
    generation: int


@dataclass(frozen=True)
class Claim:
    key: str
    state: Literal["owned", "ready", "waiting", "backoff"]
    generation: int
    owner: str | None = None
    error_code: str | None = None


class ResultCache:
    def __init__(self, path: Path | str, *, lease_seconds: float = 90, lock_timeout: float = 0.5):
        self.path = Path(path)
        self.lease_seconds = lease_seconds
        self.lock_timeout = lock_timeout
        try:
            if str(path) == ":memory:" or self.path.is_symlink():
                raise OSError
            self.path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
            descriptor = os.open(self.path, os.O_CREAT | os.O_RDWR | getattr(os, "O_NOFOLLOW", 0), 0o600)
            try:
                if not stat.S_ISREG(os.fstat(descriptor).st_mode):
                    raise OSError
                os.fchmod(descriptor, 0o600)
            finally:
                os.close(descriptor)
            self._initialize()
        except (OSError, sqlite3.Error):
            raise CacheError() from None

    def _initialize(self) -> None:
        # SQLite's journal-mode transition can return BUSY without honoring its
        # busy timeout when several fresh workers open the same database.
        for attempt in range(5):
            try:
                self._initialize_once()
                return
            except CacheError as exc:
                if exc.code != "cache_unavailable" or attempt == 4:
                    raise
                time.sleep(remaining(0.025))

    def _initialize_once(self) -> None:
        with self._connection() as connection:
            version = connection.execute("PRAGMA user_version").fetchone()[0]
            if version not in (0, SCHEMA_VERSION):
                raise CacheError("cache_invalid")
            if version == SCHEMA_VERSION:
                return
            connection.execute("PRAGMA journal_mode=WAL")
            connection.executescript("""
                BEGIN IMMEDIATE;
                CREATE TABLE IF NOT EXISTS results (
                    key TEXT PRIMARY KEY, kind TEXT NOT NULL, payload TEXT NOT NULL,
                    generation INTEGER NOT NULL, completed_at REAL NOT NULL,
                    schema_version INTEGER NOT NULL
                );
                CREATE TABLE IF NOT EXISTS jobs (
                    key TEXT PRIMARY KEY, generation INTEGER NOT NULL,
                    owner TEXT, lease_until REAL NOT NULL DEFAULT 0,
                    retry_at REAL NOT NULL DEFAULT 0, error_code TEXT
                );
                PRAGMA user_version=1;
                COMMIT;
            """)

    @contextmanager
    def _connection(self, *, write=False):
        connection = None
        try:
            try:
                timeout = remaining(self.lock_timeout)
            except ServiceError:
                # Committing completed work must remain possible after the
                # outbound-work budget expires. Lock waiting is still bounded.
                timeout = 0.05
            connection = sqlite3.connect(self.path, timeout=timeout, isolation_level=None)
            connection.row_factory = sqlite3.Row
            connection.execute("PRAGMA synchronous=FULL")
            if write:
                connection.execute("BEGIN IMMEDIATE")
            yield connection
            if write:
                connection.commit()
        except (sqlite3.Error, OSError):
            if connection and connection.in_transaction:
                connection.rollback()
            raise CacheError() from None
        finally:
            if connection:
                connection.close()

    def read_many(self, keys: list[str], model: type[T], kind: str) -> dict[str, StoredResult]:
        found: dict[str, StoredResult] = {}
        with self._connection() as connection:
            for key in dict.fromkeys(keys):
                row = connection.execute("SELECT * FROM results WHERE key=?", (key,)).fetchone()
                if row is None:
                    continue
                if row["schema_version"] != SCHEMA_VERSION or row["kind"] != kind:
                    raise CacheError("cache_invalid")
                try:
                    value = model.model_validate_json(row["payload"], strict=True)
                except (ValidationError, ValueError, TypeError):
                    raise CacheError("cache_invalid") from None
                found[key] = StoredResult(value, row["generation"])
        return found

    def claim_many(self, keys: list[str], *, after: dict[str, int] | None = None) -> dict[str, Claim]:
        """Normal reads use generation zero; refreshes use the observed generation."""
        after = after or {}
        claims = {}
        now = time.time()
        with self._connection(write=True) as connection:
            for key in sorted(set(keys)):
                result = connection.execute("SELECT generation FROM results WHERE key=?", (key,)).fetchone()
                if result and result["generation"] > after.get(key, 0):
                    claims[key] = Claim(key, "ready", result["generation"])
                    continue
                job = connection.execute("SELECT * FROM jobs WHERE key=?", (key,)).fetchone()
                if job and job["owner"] and job["lease_until"] > now:
                    claims[key] = Claim(key, "waiting", job["generation"])
                    continue
                if job and job["retry_at"] > now:
                    code = job["error_code"] if job["error_code"] in MESSAGES else "agent_failed"
                    claims[key] = Claim(key, "backoff", job["generation"], error_code=code)
                    continue
                generation = max(job["generation"] if job else 0, result["generation"] if result else 0) + 1
                owner = uuid.uuid4().hex
                connection.execute("""
                    INSERT INTO jobs(key,generation,owner,lease_until,retry_at,error_code)
                    VALUES(?,?,?,?,0,NULL) ON CONFLICT(key) DO UPDATE SET
                    generation=excluded.generation,owner=excluded.owner,
                    lease_until=excluded.lease_until,retry_at=0,error_code=NULL
                """, (key, generation, owner, now + self.lease_seconds))
                claims[key] = Claim(key, "owned", generation, owner)
        return claims

    def complete(self, claim: Claim, value: BaseModel, kind: str) -> bool:
        payload = value.model_dump_json(exclude={"cached"})
        with self._connection(write=True) as connection:
            job = connection.execute(
                "SELECT owner,generation,lease_until FROM jobs WHERE key=?", (claim.key,)
            ).fetchone()
            if not job or job["owner"] != claim.owner or job["generation"] != claim.generation or job["lease_until"] <= time.time():
                return False
            connection.execute("""
                INSERT INTO results VALUES(?,?,?,?,?,?) ON CONFLICT(key) DO UPDATE SET
                kind=excluded.kind,payload=excluded.payload,generation=excluded.generation,
                completed_at=excluded.completed_at,schema_version=excluded.schema_version
            """, (claim.key, kind, payload, claim.generation, time.time(), SCHEMA_VERSION))
            connection.execute("UPDATE jobs SET owner=NULL,lease_until=0,retry_at=0,error_code=NULL WHERE key=?", (claim.key,))
        return True

    def fail(self, claim: Claim, code: str, *, retry_delay: float = 60) -> None:
        code = code if code in MESSAGES else "agent_failed"
        with self._connection(write=True) as connection:
            connection.execute("""
                UPDATE jobs SET owner=NULL,lease_until=0,retry_at=?,error_code=?
                WHERE key=? AND owner=? AND generation=?
            """, (time.time() + retry_delay, code, claim.key, claim.owner, claim.generation))

    def release(self, claim: Claim) -> None:
        self.fail(claim, "cache_busy", retry_delay=0)
