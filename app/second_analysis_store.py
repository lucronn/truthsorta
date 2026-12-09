"""Durable, revision-bound second readings and their attributable reviewer checks."""
import logging
import math
import threading
import time
from uuid import uuid4
from typing import Literal

from pydantic import BaseModel, Field, ValidationError

from .budget import work_budget
from .cache import cache_key
from .card_review import subject_hash
from .editorial import saved_archive_comment, saved_archive_post
from .errors import ServiceError
from .review_registry import ReviewRegistry
from .second_analysis import ANALYSIS_POLICY, ReadingProgress, SecondAnalysis, analyze
from .second_analysis_rules import LESSON_CATALOG
from .review_quota import QUOTA_CODES, QuotaError, second_reader_capacity


class AnalysisState(BaseModel):
    status: Literal["available", "processing", "ready"]
    report: SecondAnalysis | None = None
    applied_checks: list[str] = Field(default_factory=list)
    error_code: str | None = None
    retry_after_seconds: int | None = None


def install(store):
    with store._connection(write=True) as db:
        db.execute("""CREATE TABLE IF NOT EXISTS second_analysis_reports (
            revision TEXT PRIMARY KEY, item_id TEXT NOT NULL, post_id TEXT NOT NULL,
            payload TEXT NOT NULL, created_at REAL NOT NULL)""")
        db.execute("""CREATE TABLE IF NOT EXISTS second_analysis_lessons (
            check_id TEXT PRIMARY KEY, first_revision TEXT NOT NULL, activated_at REAL NOT NULL)""")
        db.execute("""CREATE TABLE IF NOT EXISTS second_analysis_jobs (
            item_id TEXT PRIMARY KEY, post_id TEXT NOT NULL, queued_at REAL NOT NULL,
            priority INTEGER NOT NULL DEFAULT 0, ready_at REAL NOT NULL DEFAULT 0,
            attempts INTEGER NOT NULL DEFAULT 0, owner TEXT, lease_until REAL NOT NULL DEFAULT 0,
            error_code TEXT, checkpoint_revision TEXT, checkpoint TEXT)""")
        columns = {r["name"] for r in db.execute("PRAGMA table_info(second_analysis_jobs)")}
        for column in ("checkpoint_revision", "checkpoint"):
            if column not in columns:
                db.execute(f"ALTER TABLE second_analysis_jobs ADD COLUMN {column} TEXT")
        # Earlier workers counted a capacity wait as a failed inference.
        db.execute("""UPDATE second_analysis_jobs SET attempts=0 WHERE attempts>0 AND error_code IN (?,?,?,?)""",
                   tuple(sorted(QUOTA_CODES)))
        db.execute("CREATE INDEX IF NOT EXISTS second_analysis_priority ON second_analysis_jobs(priority,ready_at)")
        # Triggers include publications from separate, already-running warmer/research processes.
        upsert = """ ON CONFLICT(item_id) DO UPDATE SET post_id=excluded.post_id,
            ready_at=0, attempts=0, owner=NULL, lease_until=0, error_code=NULL"""
        add = """INSERT INTO second_analysis_jobs(item_id,post_id,queued_at)
            VALUES(NEW.item_id,coalesce(json_extract(NEW.input_json,'$.post_id'),NEW.item_id),
            CAST(strftime('%s','now') AS REAL))""" + upsert
        db.execute(f"""CREATE TRIGGER IF NOT EXISTS second_analysis_publish AFTER INSERT ON item_reviews
            BEGIN {add}; END""")
        db.execute(f"""CREATE TRIGGER IF NOT EXISTS second_analysis_rebind AFTER UPDATE OF input_key,result_key,input_json ON item_reviews
            WHEN OLD.result_key != NEW.result_key OR OLD.input_key != NEW.input_key OR OLD.input_json != NEW.input_json
            BEGIN {add}; END""")
        db.execute(f"""CREATE TRIGGER IF NOT EXISTS second_analysis_refresh AFTER UPDATE OF generation ON results
            WHEN NEW.kind='sourced-review' AND OLD.generation != NEW.generation
            BEGIN
                INSERT INTO second_analysis_jobs(item_id,post_id,queued_at)
                SELECT item_id,coalesce(json_extract(input_json,'$.post_id'),item_id),CAST(strftime('%s','now') AS REAL)
                FROM item_reviews WHERE item_id=json_extract(NEW.payload,'$.final_review.item_id')
                AND result_key=NEW.key {upsert};
            END""")


def _subject(store, post_id, item_id):
    saved = (saved_archive_post(item_id, store) if item_id == post_id
             else saved_archive_comment(post_id, item_id, store))
    try:
        body = store.saved_input(item_id, current=True)
    except ServiceError as exc:
        if exc.code in {"cached_review_missing", "review_content_changed"}:
            raise ServiceError("post_not_found" if item_id == post_id else "comment_not_found") from None
        raise
    # Cached/read timestamps and editorial signatures change independently of the evidence.
    review = saved.review.model_dump(mode="json", exclude={
        "fact_check": {"latency_ms", "checked_at", "cached", "final_review"},
        "harm": {"cached"}, "content_harm": {"cached"}, "harm_composition": {"graded_at"},
    })
    revision = cache_key("second-analysis", {"policy": ANALYSIS_POLICY},
                         {"subject": subject_hash(body), "review": review})
    return revision, body, saved.review


def analysis_state(post_id, comment_id=None, *, submit=False, store=None):
    store = store or ReviewRegistry()
    item_id = comment_id or post_id
    if comment_id == post_id:
        raise ServiceError("comment_not_found")
    if submit:
        with store._connection() as db:
            installed = db.execute("SELECT 1 FROM sqlite_schema WHERE name='second_analysis_jobs'").fetchone()
        if not installed:
            install(store)
    with store._connection(write=submit) as db:
        revision, _, _ = _subject(store, post_id, item_id)
        if not db.execute("SELECT 1 FROM sqlite_schema WHERE name='second_analysis_reports'").fetchone():
            return AnalysisState(status="available")
        found = db.execute("SELECT payload FROM second_analysis_reports WHERE revision=?", (revision,)).fetchone()
        if found:
            report = SecondAnalysis.model_validate_json(found[0])
            active = {row[0] for row in db.execute("SELECT check_id FROM second_analysis_lessons")}
            return AnalysisState(status="ready", report=report, applied_checks=[k for k in report.lesson_ids if k in active])
        now = time.time()
        if submit:
            db.execute("""INSERT INTO second_analysis_jobs(item_id,post_id,queued_at,priority)
                VALUES(?,?,?,1) ON CONFLICT(item_id) DO UPDATE SET priority=1,
                attempts=CASE WHEN attempts>=3 AND ready_at<=? THEN 0 ELSE attempts END,
                error_code=CASE WHEN ready_at<=? THEN NULL ELSE error_code END""", (item_id, post_id, now, now, now))
        job = db.execute("SELECT ready_at, attempts, error_code FROM second_analysis_jobs WHERE item_id=?", (item_id,)).fetchone()
        if not job:
            return AnalysisState(status="available")
        if job["error_code"] in QUOTA_CODES:
            return AnalysisState(status="processing", retry_after_seconds=max(3, math.ceil(job["ready_at"] - now)))
        if job["error_code"] and (job["attempts"] >= 3 or job["ready_at"] > now):
            return AnalysisState(status="available", error_code=job["error_code"],
                                 retry_after_seconds=max(0, math.ceil(job["ready_at"] - now)))
        return AnalysisState(status="processing", retry_after_seconds=3)


def _claim(store):
    now = time.time()
    owner = str(uuid4())
    with store._connection(write=True) as db:
        row = db.execute("""SELECT item_id,post_id FROM second_analysis_jobs
            WHERE attempts<3 AND ready_at<=? AND lease_until<=?
            ORDER BY priority DESC,queued_at,item_id LIMIT 1""", (now, now)).fetchone()
        if not row:
            return None
        db.execute("UPDATE second_analysis_jobs SET owner=?,lease_until=? WHERE item_id=?", (owner, now + 210, row["item_id"]))
    return row["item_id"], row["post_id"], owner


def run_once(store, *, reviewer=None):
    job = _claim(store)
    if not job:
        return False
    item_id, post_id, owner = job
    try:
        with work_budget(170), second_reader_capacity():
            revision, body, review = _subject(store, post_id, item_id)
            with store._connection() as db:
                saved = db.execute("SELECT 1 FROM second_analysis_reports WHERE revision=?", (revision,)).fetchone()
                row = db.execute("""SELECT checkpoint FROM second_analysis_jobs
                    WHERE item_id=? AND owner=? AND checkpoint_revision=?""", (item_id, owner, revision)).fetchone()
            report = None
            if not saved and reviewer is not None:
                report = reviewer(body, review)
            elif not saved:
                progress = None
                if row and row["checkpoint"]:
                    try:
                        progress = ReadingProgress.model_validate_json(row["checkpoint"])
                    except ValidationError:
                        pass  # A damaged private draft can be rebuilt from the archived item.

                def checkpoint(value):
                    with store._connection(write=True) as db:
                        written = db.execute("""UPDATE second_analysis_jobs SET checkpoint_revision=?,checkpoint=?
                            WHERE item_id=? AND owner=? AND lease_until>?""",
                            (revision, value.model_dump_json(), item_id, owner, time.time())).rowcount
                        if not written:
                            raise ServiceError("cache_busy")

                report = analyze(body, review, progress=progress, checkpoint=checkpoint)
        with store._connection(write=True) as db:
            now = time.time()
            if not db.execute("SELECT 1 FROM second_analysis_jobs WHERE item_id=? AND owner=? AND lease_until>?",
                              (item_id, owner, now)).fetchone():
                return True
            current, _, _ = _subject(store, post_id, item_id)
            if current != revision:
                db.execute("UPDATE second_analysis_jobs SET owner=NULL,lease_until=0 WHERE item_id=?", (item_id,))
                return True
            if report is not None:
                db.execute("""INSERT OR IGNORE INTO second_analysis_reports(revision,item_id,post_id,payload,created_at)
                    VALUES(?,?,?,?,?)""", (revision, item_id, post_id, report.model_dump_json(), now))
                supported = {key for finding in report.findings if finding.status == "supported" and finding.evidence
                             for key in finding.lesson_ids}
                for key in report.lesson_ids:
                    if key in supported and key in LESSON_CATALOG:
                        db.execute("INSERT OR IGNORE INTO second_analysis_lessons VALUES(?,?,?)", (key, revision, now))
            db.execute("DELETE FROM second_analysis_jobs WHERE item_id=? AND owner=?", (item_id, owner))
    except Exception as exc:
        if not isinstance(exc, ServiceError):
            logging.getLogger(__name__).warning("Second analysis failed (%s)", type(exc).__name__)
        with store._connection(write=True) as db:
            if isinstance(exc, ServiceError) and exc.code in {"post_not_found", "comment_not_found"}:
                db.execute("DELETE FROM second_analysis_jobs WHERE item_id=? AND owner=?", (item_id, owner))
            else:
                code = exc.code if isinstance(exc, ServiceError) else "agent_invalid_response"
                if isinstance(exc, QuotaError):
                    db.execute("""UPDATE second_analysis_jobs SET owner=NULL,lease_until=0,
                        ready_at=?,error_code=? WHERE item_id=? AND owner=?""",
                               (time.time() + exc.retry_after, code, item_id, owner))
                else:
                    db.execute("""UPDATE second_analysis_jobs SET attempts=attempts+1,owner=NULL,lease_until=0,
                        ready_at=?+15*(attempts+1),error_code=?,
                        checkpoint=CASE WHEN ?='agent_invalid_response' THEN NULL ELSE checkpoint END
                        WHERE item_id=? AND owner=?""", (time.time(), code, code, item_id, owner))
    return True


class SecondAnalysisWorker:
    def __init__(self):
        self.stopping = threading.Event()
        self.wake = threading.Event()
        self.thread = None

    def start(self):
        store = ReviewRegistry()
        install(store)

        def work():
            while not self.stopping.is_set():
                self.wake.clear()
                try:
                    if run_once(store):
                        continue
                except ServiceError:
                    pass
                self.wake.wait(4)

        self.thread = threading.Thread(target=work, daemon=True, name="second-analysis")
        self.thread.start()

    def stop(self):
        self.stopping.set()
        self.wake.set()
        if self.thread:
            self.thread.join(timeout=0.5)
