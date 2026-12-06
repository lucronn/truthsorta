"""Resume Sol review of saved cards. No feed ingestion or upstream analysis."""

from __future__ import annotations

import argparse
import fcntl
import json
import logging
import signal
import sqlite3
import threading
import time
from concurrent.futures import FIRST_COMPLETED, ThreadPoolExecutor, wait
from contextlib import closing
from functools import partial

from .budget import work_budget
from .cache import cache_key
from .card_review import POLICY, _research_sources, finalize_card, valid_final_review
from .card_review_batch import BatchedEditor, MAX_CARDS
from .errors import ServiceError
from .evidence import EvidenceBundle
from .free_review import _stage, image_parts
from .review_models import ReviewRequest
from .review_quota import QUOTA_CODES
from .review_registry import ReviewRegistry
from .settings import get_settings, load_environment

LOG = logging.getLogger(__name__)


class ArchiveRun:
    def __init__(self, store):
        self.store = store
        with store._connection(write=True) as db:
            db.execute("""CREATE TABLE IF NOT EXISTS archive_sol_runs (
                policy TEXT PRIMARY KEY, started_at REAL NOT NULL)""")
            db.execute("""CREATE TABLE IF NOT EXISTS archive_sol_items (
                policy TEXT NOT NULL, item_id TEXT NOT NULL, priority INTEGER NOT NULL,
                state TEXT NOT NULL DEFAULT 'pending', attempts INTEGER NOT NULL DEFAULT 0,
                retry_at REAL NOT NULL DEFAULT 0, error TEXT, PRIMARY KEY(policy,item_id))""")
            db.execute("""CREATE INDEX IF NOT EXISTS archive_sol_ready
                ON archive_sol_items(policy,state,priority,retry_at,item_id)""")
            db.execute("""CREATE TABLE IF NOT EXISTS archive_sol_calls (
                policy TEXT NOT NULL, time REAL NOT NULL, cards INTEGER NOT NULL,
                input_tokens INTEGER NOT NULL, cached_tokens INTEGER NOT NULL, output_tokens INTEGER NOT NULL, kind TEXT NOT NULL)""")
            new = db.execute(
                "INSERT OR IGNORE INTO archive_sol_runs VALUES(?,?)", (POLICY, time.time())
            ).rowcount
            if new:
                db.execute(
                    """INSERT INTO archive_sol_items(policy,item_id,priority)
                    SELECT ?,i.item_id, CASE WHEN json_extract(i.input_json,'$.item_type')='post' THEN 0
                        WHEN json_extract(r.payload,'$.content_harm.score')>=45 THEN 1
                        WHEN json_extract(r.payload,'$.content_harm.score')>0 THEN 2 ELSE 3 END
                    FROM item_reviews i JOIN results r ON r.key=i.result_key
                    WHERE r.kind='sourced-review' AND (coalesce(json_extract(r.payload,'$.provider'),'')!='local'
                        OR json_extract(i.input_json,'$.item_type')='post')""",
                    (POLICY,),
                )
            # The process holds the exclusive run lock throughout its lifetime.
            db.execute(
                "UPDATE archive_sol_items SET state='pending' WHERE policy=? AND state='working'", (POLICY,)
            )

    def take(self, limit):
        if limit < 1:
            return []
        with self.store._connection(write=True) as db:
            now = time.time()
            due = """SELECT item_id,attempts,error FROM archive_sol_items WHERE policy=? AND state='pending' AND retry_at<=?"""
            chosen = {}
            for p in range(4):
                for row in db.execute(
                    due + " AND priority=? ORDER BY retry_at,item_id DESC LIMIT ?",
                    (POLICY, now, p, limit // 4),
                ):
                    chosen[row[0]] = tuple(row)
            if len(chosen) < limit:
                for row in db.execute(
                    due + " ORDER BY priority,retry_at,item_id DESC LIMIT ?", (POLICY, now, limit)
                ):
                    chosen[row[0]] = tuple(row)
                    if len(chosen) == limit:
                        break
            db.executemany(
                "UPDATE archive_sol_items SET state='working' WHERE policy=? AND item_id=?",
                [(POLICY, i) for i in chosen],
            )
        return list(chosen.values())

    def finish(self, entries):
        with self.store._connection(write=True) as db:
            db.executemany(
                """UPDATE archive_sol_items SET state=?,attempts=attempts+?,retry_at=?,error=?
                WHERE policy=? AND item_id=?""",
                entries,
            )

    def record(self, cards, usage, *, kind="editorial"):
        with self.store._connection(write=True) as db:
            db.execute(
                "INSERT INTO archive_sol_calls VALUES(?,?,?,?,?,?,?)",
                (
                    POLICY,
                    time.time(),
                    cards,
                    usage.get("input_tokens", 0),
                    (usage.get("input_tokens_details") or {}).get("cached_tokens", 0),
                    usage.get("output_tokens", 0),
                    kind,
                ),
            )

    def research(self, queries):
        key = cache_key("archive-source-search", {"policy": POLICY}, queries)
        return _stage(
            key,
            "archive-source-search",
            EvidenceBundle,
            lambda: _research_sources(queries, on_usage=lambda u: self.record(1, u, kind="search")),
            store=self.store,
        )


def status(path):
    if not path.is_file():
        return {"initialized": False}
    with closing(sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True, timeout=10)) as db:
        if not db.execute("SELECT 1 FROM sqlite_master WHERE name='archive_sol_items'").fetchone():
            return {"initialized": False}
        now = time.time()
        states = dict(
            db.execute(
                "SELECT state,count(*) FROM archive_sol_items WHERE policy=? GROUP BY state", (POLICY,)
            )
        )
        ready, next_at = db.execute(
            """SELECT count(CASE WHEN retry_at<=? THEN 1 END),min(retry_at)
            FROM archive_sol_items WHERE policy=? AND state='pending'""",
            (now, POLICY),
        ).fetchone()
        errors = dict(
            db.execute(
                """SELECT error,count(*) FROM archive_sol_items WHERE policy=? AND state='pending'
            AND error IS NOT NULL GROUP BY error""",
                (POLICY,),
            )
        )
        calls, turns, largest, inputs, cached, outputs = db.execute(
            """SELECT count(*),sum(cards),max(cards),
            sum(input_tokens),sum(cached_tokens),sum(output_tokens) FROM archive_sol_calls WHERE policy=? AND kind='editorial'""",
            (POLICY,),
        ).fetchone()
        search_calls, search_tokens = db.execute(
            """SELECT count(*),sum(input_tokens+output_tokens) FROM archive_sol_calls
            WHERE policy=? AND kind='search'""",
            (POLICY,),
        ).fetchone()
    return dict(
        initialized=True,
        total=sum(states.values()),
        published=states.get("published", 0),
        already_reviewed=states.get("already_reviewed", 0),
        working=states.get("working", 0),
        pending=states.get("pending", 0),
        ready=ready,
        next_retry=max(0, int((next_at or now) - now)),
        errors=errors,
        requests=calls,
        card_turns=turns or 0,
        largest_batch=largest or 0,
        input_tokens=inputs or 0,
        cached_input_tokens=cached or 0,
        output_tokens=outputs or 0,
        openai_search_requests=search_calls,
        openai_search_tokens=search_tokens or 0,
    )


def archive_images(store, body):
    try:
        return image_parts(body)
    except (ServiceError, ValueError) as original:
        with store._connection() as db:
            row = db.execute("SELECT payload FROM item_display WHERE item_id=?", (body.item_id,)).fetchone()
        media = json.loads(row[0]).get("media_attachments", []) if row else []
        previews = {
            m["url"]: m["preview_url"]
            for m in media
            if m.get("type") == "image" and m.get("url") and m.get("preview_url")
        }
        urls = [previews.get(u, u) for u in body.image_urls]
        if urls == body.image_urls:
            raise ServiceError("evidence_unavailable") from original
        alternate = ReviewRequest.model_validate({**body.model_dump(), "image_urls": urls})
        parts = image_parts(alternate)
        for index, part in enumerate(parts):
            if urls[index] != body.image_urls[index]:
                part["archived_preview"] = True
        return parts


def review_saved(ledger, editor, item_id, attempts, error):
    store = ledger.store
    body = store.saved_input(item_id)
    found = store.lookup(body)
    if found is None:
        raise ServiceError("cached_review_missing")
    key, saved = found
    if valid_final_review(body, saved.value):
        return "already_reviewed"
    isolated = attempts >= 2 and error in {"agent_invalid_response", "agent_timeout", "agent_failed"}
    with work_budget(650):
        result = finalize_card(
            body,
            saved.value,
            store,
            ask=partial(editor.ask, solo=isolated),
            load_images=partial(archive_images, store),
            research=ledger.research,
        )
    if not store.publish_supplement(body, key, saved.generation, result, archived=True):
        raise ServiceError("cache_busy")
    return "published"


def run(store, stop, *, workers=80, parallel=8, size=MAX_CARDS, limit=None):
    ledger = ArchiveRun(store)
    editor = BatchedEditor(ledger.record, size=size, parallel=parallel)
    outstanding = {}
    scheduled = 0
    last_report = 0.0
    resume_dispatch = 0.0
    try:
        with ThreadPoolExecutor(max_workers=workers, thread_name_prefix="archive-card") as pool:
            while True:
                if not stop.is_set() and time.monotonic() >= resume_dispatch:
                    room = workers - len(outstanding)
                    if limit is not None:
                        room = min(room, limit - scheduled)
                    for item_id, attempts, error in ledger.take(room):
                        future = pool.submit(review_saved, ledger, editor, item_id, attempts, error)
                        outstanding[future] = (item_id, attempts)
                        scheduled += 1
                if not outstanding:
                    report = status(store.path)
                    if stop.is_set() or not report["pending"] or (limit is not None and scheduled >= limit):
                        break
                    stop.wait(max(1, min(30, max(report["next_retry"], resume_dispatch - time.monotonic()))))
                    continue
                done, _ = wait(outstanding, timeout=2, return_when=FIRST_COMPLETED)
                updates = []
                for future in done:
                    item_id, attempts = outstanding.pop(future)
                    try:
                        state = future.result()
                        updates.append((state, 0, 0, None, POLICY, item_id))
                    except Exception as exc:
                        code = exc.code if isinstance(exc, ServiceError) else "internal_error"
                        if not isinstance(exc, ServiceError):
                            LOG.error("Archive card %s raised %s", item_id, type(exc).__name__)
                        pause = max(
                            getattr(exc, "retry_after", 0),
                            5 if code == "cache_busy" else min(1800, 30 * 2 ** min(attempts, 6)),
                        )
                        if code in QUOTA_CODES:
                            resume_dispatch = max(
                                resume_dispatch, time.monotonic() + max(1, getattr(exc, "retry_after", 30))
                            )
                        updates.append(
                            (
                                "pending",
                                int(code not in QUOTA_CODES),
                                time.time() + pause,
                                code,
                                POLICY,
                                item_id,
                            )
                        )
                if updates:
                    ledger.finish(updates)
                if time.monotonic() - last_report >= 60:
                    print(json.dumps(status(store.path)), flush=True)
                    last_report = time.monotonic()
    finally:
        editor.close()
    return status(store.path)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("run", "status"))
    parser.add_argument("--workers", type=int, default=80)
    parser.add_argument("--parallel", type=int, default=8)
    parser.add_argument("--batch-size", type=int, default=MAX_CARDS)
    parser.add_argument("--limit", type=int, help="Stop after dispatching this many saved cards.")
    args = parser.parse_args()
    if not (
        1 <= args.workers <= 256
        and 1 <= args.parallel <= 32
        and 1 <= args.batch_size <= MAX_CARDS
        and (args.limit is None or args.limit > 0)
    ):
        parser.error("Invalid archive worker, batch size or limit")
    load_environment()
    path = get_settings().cache_path
    if args.command == "status":
        print(json.dumps(status(path)))
        return
    stop = threading.Event()
    for sig in (signal.SIGTERM, signal.SIGINT):
        signal.signal(sig, lambda *_: stop.set())
    with path.with_name(path.name + ".sol-backfill.lock").open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            parser.exit(1, "The archive backfill is already running.\n")
        print(
            json.dumps(
                run(
                    ReviewRegistry(path, lease_seconds=900, lock_timeout=15),
                    stop,
                    workers=args.workers,
                    parallel=args.parallel,
                    size=args.batch_size,
                    limit=args.limit,
                )
            )
        )


if __name__ == "__main__":
    main()
