"""Durable local review work. Polling is read-only; final results use cache fences."""
from __future__ import annotations

import threading
import time
import json
from concurrent.futures import ThreadPoolExecutor, as_completed
from contextvars import copy_context
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from .budget import work_budget
from .errors import ServiceError
from .models import StatusID
from .review import compose_saved_review, lookup_saved_fact, persist_published_grade
from .review_batch import MAX_BATCH, MAX_CHARS, batch_review
from .review_models import ItemReview, ReviewRequest
from .review_registry import ReviewRegistry
from .review_quota import OPENAI_QUOTA_CODES, QUOTA_CODES
from .settings import get_settings, get_openai_review_fallback, get_review_candidates, get_review_settings

MAX_ATTEMPTS = 3
RECOVERABLE = {"agent_failed", "agent_timeout", "agent_invalid_response", "deadline_exceeded",
               "evidence_unavailable"}


def wait_phase(code):
    if code in OPENAI_QUOTA_CODES.values():
        return "openai_wait"
    return "quota_wait" if code == "review_quota_exhausted" else "rate_wait"


class ReviewIDs(BaseModel):
    model_config = ConfigDict(extra="forbid")
    item_ids: list[StatusID] = Field(min_length=1, max_length=100)


class ReviewState(BaseModel):
    status: Literal["pending", "done", "error"]
    phase: str | None = None
    result: ItemReview | None = None
    error_code: str | None = None
    retry_after_seconds: int | None = None


class ReviewBatchState(BaseModel):
    items: dict[str, ReviewState]


class ReviewQueue(ReviewRegistry):
    def __init__(self, path=None, *, work_seconds=120, lock_timeout=0.5):
        super().__init__(path, lease_seconds=work_seconds + 30, lock_timeout=lock_timeout)
        self.work_seconds = work_seconds
        self._recovered = False
        with self._connection(write=True) as db:
            db.execute("""CREATE TABLE IF NOT EXISTS review_queue (
                key TEXT PRIMARY KEY, input_json TEXT NOT NULL, state TEXT NOT NULL,
                phase TEXT NOT NULL, created_at REAL NOT NULL, error_code TEXT)""")
            columns = {row[1] for row in db.execute("PRAGMA table_info(review_queue)")}
            if "attempts" not in columns:
                db.execute("ALTER TABLE review_queue ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0")

    def snapshot(self, ids, *, submit=False):
        result = {}
        for item_id in dict.fromkeys(ids):
            try:
                body = self.observed(item_id)
                # Reuse bindings across provider changes and recover completed
                # results even if a process stopped before writing the binding.
                found = lookup_saved_fact(self, body)
                key = self.job_key(body)
                if found:
                    if submit:
                        self.remember(body, found[0])
                    reviewed = compose_saved_review(body, found[1].value, persist_grade=submit, grade_store=self)
                    result[item_id] = ReviewState(status="done", result=reviewed)
                    continue
                with self._connection(write=submit) as db:
                    row = db.execute("""SELECT q.*,j.retry_at FROM review_queue q LEFT JOIN jobs j USING(key)
                        WHERE q.key=?""", (key,)).fetchone()
                    if submit and (not row or row["state"] == "error" and (row["retry_at"] or 0) <= time.time()):
                        db.execute("""INSERT INTO review_queue(key,input_json,state,phase,created_at,error_code)
                            VALUES(?,?,'pending','queued',?,NULL)
                            ON CONFLICT(key) DO UPDATE SET state='pending',phase='queued',error_code=NULL,attempts=0""",
                                   (key, body.model_dump_json(), time.time()))
                        row = None
                    if row and row["state"] == "error":
                        result[item_id] = ReviewState(status="error", error_code=row["error_code"],
                            retry_after_seconds=max(1, int((row["retry_at"] or time.time()) - time.time()) + 1))
                    elif row or submit:
                        result[item_id] = ReviewState(status="pending", phase=row["phase"] if row else "queued",
                            error_code=row["error_code"] if row else None,
                            retry_after_seconds=max(1, int(row["retry_at"] - time.time()) + 1) if row and row["retry_at"] and row["retry_at"] > time.time() else None)
                    else:
                        result[item_id] = ReviewState(status="error", error_code="cached_review_missing")
            except ServiceError as exc:
                result[item_id] = ReviewState(status="error", error_code=exc.code)
        return ReviewBatchState(items=result)

    def recover_quota_failures(self):
        # Worker-only migration: a lookup must never enqueue or alter saved work.
        # Retry once through the provider pool; its persisted quotas still apply.
        if self._recovered:
            return
        routes = get_review_candidates(vision=True)
        paid = get_openai_review_fallback()
        if paid:
            routes = [*routes, paid]
        pool = json.dumps({
            "routes": [(c.provider, c.model) for c in routes],
            "openai_overflow": (paid.daily_requests, paid.requests_per_minute) if paid else None,
            "reconsider_local_daily_backoff": bool(paid and not paid.daily_requests),
        })
        with self._connection(write=True) as db:
            db.execute("CREATE TABLE IF NOT EXISTS review_worker_config (name TEXT PRIMARY KEY,value TEXT NOT NULL)")
            previous = db.execute("SELECT value FROM review_worker_config WHERE name='vision_pool'").fetchone()
            changed = previous is None or previous[0] != pool
            keys = [row[0] for row in db.execute("""SELECT q.key FROM review_queue q LEFT JOIN jobs j USING(key)
                WHERE ((q.state='error' OR (? AND q.state='pending' AND q.phase IN ('queued','quota_wait','rate_wait')))
                    AND coalesce(q.error_code,j.error_code) IN ('review_quota_exhausted','review_rate_limited')
                   OR (? AND q.state='pending' AND q.phase='openai_wait'
                    AND q.error_code='review_openai_quota_exhausted'))
                AND (j.owner IS NULL OR j.lease_until<=?)
                AND NOT EXISTS (SELECT 1 FROM results r WHERE r.key=q.key)""",
                (changed, changed and bool(paid and not paid.daily_requests), time.time()))]
            for key in keys:
                db.execute("UPDATE jobs SET retry_at=0,error_code=NULL WHERE key=?", (key,))
                db.execute("""UPDATE review_queue SET state='pending',phase='queued',
                    attempts=CASE WHEN state='error' THEN 0 ELSE attempts END,
                    error_code=NULL WHERE key=?""", (key,))
            db.execute("INSERT OR REPLACE INTO review_worker_config VALUES('vision_pool',?)", (pool,))
        self._recovered = True

    def run_once(self, *, prioritize_images: bool = False, only_posts: tuple[str, ...] | None = None,
                 editor=None, prefer_unstarted: bool = False):
        if only_posts is None:
            self.recover_quota_failures()
        elif not only_posts:
            return False
        scope = "" if only_posts is None else """AND json_extract(q.input_json,'$.item_type')='post'
            AND json_extract(q.input_json,'$.item_id') IN (SELECT value FROM json_each(?))"""
        # Old drafts ready for final review can share a Sol call without
        # waiting for unrelated source gathering in the same queue batch.
        staged = "EXISTS(SELECT 1 FROM card_review_drafts d WHERE d.key=q.key)" if only_posts is not None else "0"
        unstarted = "j.key IS NULL" if only_posts is not None and prefer_unstarted else "0"
        with work_budget(self.work_seconds):
            with self._connection() as db:
                rows = db.execute(f"""SELECT q.*, {staged} AS staged, {unstarted} AS unstarted
                    FROM review_queue q LEFT JOIN jobs j USING(key)
                    WHERE q.state IN ('pending','active') AND (j.owner IS NULL OR j.lease_until<=?)
                    AND coalesce(j.retry_at,0)<=? {scope}
                    ORDER BY unstarted DESC, staged DESC, CASE
                        WHEN ? AND json_extract(q.input_json,'$.item_type')='comment'
                            AND json_array_length(q.input_json,'$.image_urls')>0 THEN 0
                        WHEN json_extract(q.input_json,'$.item_type')='post' THEN 1
                        ELSE 2 END,
                    q.created_at LIMIT ?""", (time.time(), time.time(), *((json.dumps(only_posts),) if only_posts is not None else ()),
                                                prioritize_images, MAX_BATCH)).fetchall()
            bodies, size = {}, 0
            first_pass = {row["key"] for row in rows if row["unstarted"]}
            for row in rows:
                body = ReviewRequest.model_validate_json(row["input_json"])
                chars = len(body.model_dump_json())
                # Image jobs are separate, keeping attribution unambiguous and
                # preventing image downloads from delaying an entire text batch.
                if bodies and (row["staged"] != rows[0]["staged"] or
                               not row["staged"] and (row["attempts"] > 0 or body.image_urls or next(iter(bodies.values())).image_urls or size + chars > MAX_CHARS)):
                    break
                bodies[row["key"]] = body
                size += chars
                if row["attempts"] > 0 and not row["staged"]:
                    # A failed large response retries as one item so one long
                    # or malformed output cannot repeatedly strand its peers.
                    break
            if not bodies:
                return False
            claims = self.claim_many(list(bodies))
            owned = {}
            for key, claim in claims.items():
                if claim.state == "owned":
                    owned[key] = bodies[key]
                    with self._connection(write=True) as db:
                        db.execute("""UPDATE review_queue SET attempts=attempts+1 WHERE key=? AND EXISTS
                            (SELECT 1 FROM jobs WHERE key=? AND owner=? AND generation=? AND lease_until>?)""",
                                   (key, key, claim.owner, claim.generation, time.time()))
                elif claim.state == "ready":
                    self.remember(bodies[key], key)
                    with self._connection(write=True) as db:
                        db.execute("UPDATE review_queue SET state='done',phase='done' WHERE key=?", (key,))
                elif claim.state == "backoff":
                    with self._connection(write=True) as db:
                        quota = claim.error_code in QUOTA_CODES
                        db.execute("UPDATE review_queue SET state=?,phase=?,error_code=? WHERE key=? AND state='pending'",
                                   ("pending" if quota else "error", wait_phase(claim.error_code) if quota else "failed", claim.error_code, key))
            finished = set()
            drafts = {}

            def progress(keys, phase):
                with self._connection(write=True) as db:
                    for key in keys:
                        db.execute("""UPDATE review_queue SET state='active',phase=?,error_code=NULL WHERE key=? AND EXISTS
                            (SELECT 1 FROM jobs WHERE key=? AND owner=? AND generation=? AND lease_until>?)""",
                                   (phase, key, key, claims[key].owner, claims[key].generation, time.time()))

            def fail_item(key, value, *, editorial=False):
                if key in finished:
                    return
                claim = claims[key]
                with self._connection(write=True) as db:
                    attempts = db.execute("SELECT attempts FROM review_queue WHERE key=?", (key,)).fetchone()[0]
                    quota = value.code in QUOTA_CODES
                    retry = editorial or quota or value.code in RECOVERABLE and attempts < MAX_ATTEMPTS
                    phase = wait_phase(value.code) if quota else "retrying" if retry else "failed"
                    db.execute("""UPDATE review_queue SET state=?,phase=?,error_code=?,attempts=max(0,attempts-?) WHERE key=? AND EXISTS
                        (SELECT 1 FROM jobs WHERE key=? AND owner=? AND generation=? AND lease_until>?)""",
                               ("pending" if retry else "error", phase, value.code, int(quota or editorial),
                                key, key, claim.owner, claim.generation, time.time()))
                self.fail(claim, value.code, retry_delay=max(getattr(value, "retry_after", 0), get_settings().retry_delay,
                                                            30 if editorial else 0))
                finished.add(key)

            def collect(key, value):
                if isinstance(value, ServiceError):
                    fail_item(key, value)
                else:
                    self.stage_draft(claims[key], value)
                    if key not in first_pass:
                        drafts[key] = value
                        return
                    # A history worker dedicated to untouched posts hands its
                    # durable draft to the final editors immediately. The
                    # generation fence protects it if other source work is slow.
                    with self._connection(write=True) as db:
                        db.execute("""UPDATE review_queue SET state='pending',phase='final_review',error_code=NULL
                            WHERE key=? AND EXISTS (SELECT 1 FROM jobs WHERE key=? AND owner=? AND generation=?)""",
                            (key, key, claims[key].owner, claims[key].generation))
                    self.release(claims[key])
                    finished.add(key)

            try:
                for key in owned:
                    saved = self.pending_draft(claims[key])
                    if saved is not None:
                        drafts[key] = saved
                upstream = {key: body for key, body in owned.items() if key not in drafts}
                if upstream:
                    progress(list(upstream), "planning")
                    primary = get_review_settings()
                    alternative = get_review_settings(vision=True) if primary.provider == "mercury" else None
                    with self._connection() as db:
                        attempts = [db.execute("SELECT attempts FROM review_queue WHERE key=?", (key,)).fetchone()[0] for key in upstream]
                    if (alternative and alternative.api_key and all(n >= MAX_ATTEMPTS for n in attempts)
                            and all(not body.image_urls for body in upstream.values())):
                        batch_review(upstream, collect, progress, cfg=alternative)
                    else:
                        batch_review(upstream, collect, progress)
                if drafts:
                    progress(list(drafts), "final_review")
                    # The archive editor bounds its own HTTP concurrency and can
                    # fit an entire ready group into one card-isolated request.
                    parallel = len(drafts) if editor is not None and only_posts is not None else 3
                    with ThreadPoolExecutor(max_workers=parallel) as pool:
                        options = {"ask": editor.ask} if editor is not None else {}
                        futures = {pool.submit(copy_context().run, self.publish_card, owned[k], claims[k], v, **options): k
                                   for k, v in drafts.items()}
                        for future in as_completed(futures):
                            key = futures[future]
                            try:
                                future.result()
                            except ServiceError as exc:
                                fail_item(key, exc, editorial=True)
                                continue
                            self.remember(owned[key], key)
                            with self._connection(write=True) as db:
                                db.execute("UPDATE review_queue SET state='done',phase='done',error_code=NULL WHERE key=?", (key,))
                            finished.add(key)
                            persist_published_grade(self, owned[key])
            except Exception as exc:
                error = exc if isinstance(exc, ServiceError) else ServiceError("agent_failed")
                for key in owned:
                    if key not in finished:
                        fail_item(key, error, editorial=key in drafts)
            finally:
                for key in owned:
                    if key not in finished:
                        fail_item(key, ServiceError("agent_invalid_response"), editorial=key in drafts)
                    self.release(claims[key])
            return True


class ReviewWorkers:
    def __init__(self):
        self.stop_event = threading.Event()
        self.threads = []

    def start(self):
        from .openai_review_fallback import process_saved_gap

        def run(primary_worker):
            store = None
            next_gap_check = 0.0
            while not self.stop_event.is_set():
                try:
                    if store is None:
                        store = ReviewQueue()
                    worked = False
                    if primary_worker and time.monotonic() >= next_gap_check:
                        next_gap_check = time.monotonic() + 15
                        worked = process_saved_gap(store)
                    if not worked:
                        worked = store.run_once(prioritize_images=not primary_worker)
                except Exception:
                    worked = False  # Durable work remains available after recovery.
                self.stop_event.wait(0.2 if worked else 0.5)
        self.threads = [threading.Thread(target=run, args=(i == 0,), daemon=True, name=f"review-{i}") for i in range(2)]
        for thread in self.threads:
            thread.start()

    def stop(self):
        self.stop_event.set()
        for thread in self.threads:
            thread.join(timeout=0.5)
