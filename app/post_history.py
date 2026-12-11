"""Ingest a finite set of older original posts and process their existing review jobs."""
from __future__ import annotations

import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
import json
import logging
from pathlib import Path
import signal
import threading
import time

import httpx
from pydantic import BaseModel, Field, model_validator

from .errors import ServiceError
from .card_review import valid_final_review
from .card_review_batch import BatchedEditor
from .models import FeedPage, StatusID
from .review_models import FactReview, ReviewRequest
from .review_queue import ReviewQueue
from .review_registry import is_trump_account
from .settings import get_settings, load_environment
from .warm_runner import Config, runner_lock, save_state


class History(BaseModel):
    before: StatusID
    cursor: StatusID | None
    target: int = Field(ge=1, le=10000)
    ids: list[StatusID] = Field(default_factory=list)

    @model_validator(mode="after")
    def consistent(self):
        if (len(self.ids) != len(set(self.ids)) or len(self.ids) > self.target
                or any(int(i) >= int(self.before) for i in self.ids)
                or self.cursor is not None and int(self.cursor) > int(self.before)):
            raise ValueError("Inconsistent post history checkpoint")
        return self

    @property
    def more(self):
        return self.cursor is not None and len(self.ids) < self.target


def next_page(state, page):
    if page.stale or page.account.casefold() != "realdonaldtrump":
        raise ValueError("Historical feed did not return a fresh account page")
    cursor = page.next_cursor
    if cursor is not None and (not cursor.isascii() or not cursor.isdecimal() or int(cursor) >= int(state.cursor)):
        raise ValueError("Historical feed cursor did not advance")
    ids = dict.fromkeys(state.ids)
    for post in page.posts:
        if (is_trump_account(post) and post.id.isascii() and post.id.isdecimal()
                and int(post.id) < int(state.cursor) and len(ids) < state.target):
            ids[post.id] = None
    return History(before=state.before, cursor=cursor, target=state.target, ids=list(ids))


def read_history(cfg, store, target, before):
    path = cfg.state_dir / "state.json"
    if path.exists():
        state = History.model_validate_json(path.read_bytes())
        if target != state.target or before is not None and before != state.before:
            raise ValueError("This checkpoint belongs to a different history run")
        return state
    if before is None:
        with store._connection() as db:
            row = db.execute("""SELECT item_id FROM observed_items
                WHERE json_extract(input_json,'$.item_type')='post' AND lower(json_extract(input_json,'$.context'))
                LIKE 'author: @realdonaldtrump. %' ORDER BY length(item_id),item_id LIMIT 1""").fetchone()
        if not row:
            raise ValueError("Supply the starting post ID with --before")
        before = row[0]
    state = History(before=before, cursor=before, target=target)
    save_state(cfg, state.model_dump())
    return state


def inventory(store, state):
    """Read only current, item-bound publications and their durable queue state."""
    with store._connection() as db:
        rows = db.execute("""WITH ids AS (SELECT value FROM json_each(?)), queued AS (
            SELECT json_extract(q.input_json,'$.item_id') AS id, q.state, j.retry_at,
                row_number() OVER (PARTITION BY json_extract(q.input_json,'$.item_id') ORDER BY q.created_at DESC) AS seq
            FROM review_queue q LEFT JOIN jobs j USING(key)
            WHERE json_extract(q.input_json,'$.item_id') IN (SELECT value FROM ids))
            SELECT ids.value AS id, i.input_json, r.payload,
            q.state, q.retry_at FROM ids
            LEFT JOIN item_reviews i ON i.item_id=ids.value
            LEFT JOIN results r ON r.key=i.result_key AND r.kind='sourced-review'
            LEFT JOIN queued q ON q.id=ids.value AND q.seq=1""", (json.dumps(state.ids),)).fetchall()
    counts = Counter()
    submit = []
    now = time.time()
    for row in rows:
        if row["payload"]:
            body = ReviewRequest.model_validate_json(row["input_json"])
            fact = FactReview.model_validate_json(row["payload"])
            # Existing compatible publications remain readable and never require
            # regrading the stopped archive as a side effect of historical intake.
            if valid_final_review(body, fact):
                counts["reviewed"] += 1
            elif fact.final_review is None and not fact.pending_research():
                counts["previously_reviewed"] += 1
            else:
                counts["incomplete_saved"] += 1
        else:
            counts[row["state"] or "unsubmitted"] += 1
            if row["state"] in (None, "error", "done") and (row["retry_at"] or 0) <= now:
                submit.append(row["id"])
    return counts, submit


def submit_posts(store, ids):
    for start in range(0, len(ids), 50):
        store.snapshot(ids[start:start + 50], submit=True)


def report(state, counts):
    return {"target": state.target, "collected": len(state.ids), "before": state.before,
            "oldest": min(state.ids, key=int, default=None), "can_fetch_more": state.more, **counts}


def review_posts(store, selection, stop, editor, prefer_unstarted):
    while not stop.is_set():
        try:
            worked = store.run_once(only_posts=tuple(selection()), editor=editor, prefer_unstarted=prefer_unstarted)
        except ServiceError as exc:
            logging.warning("Post review worker deferred (%s)", exc.code)
            worked = False
        stop.wait(0.3 if worked else 3)


def run(cfg, store, state, client, stop, workers, editor):
    next_report = next_page_at = 0
    backoff = 30
    with ThreadPoolExecutor(max_workers=max(1, workers), thread_name_prefix="history-post") as pool:
        # A burst of rate-limited image reviews should not hold every untouched
        # text batch behind it. The other workers continue the oldest retries.
        futures = [pool.submit(review_posts, store, lambda: state.ids, stop, editor, workers > 1 and i % 3 == 0)
                   for i in range(workers)]
        try:
            while not stop.is_set():
                now = time.monotonic()
                if now >= next_report:
                    counts, retry = inventory(store, state)
                    print(json.dumps(report(state, counts)), flush=True)
                    if not state.more and counts["reviewed"] + counts["previously_reviewed"] == len(state.ids):
                        break
                    submit_posts(store, retry)
                    next_report = now + 30
                for future in futures:
                    if future.done():
                        future.result()
                if state.more and now >= next_page_at:
                    try:
                        response = client.get("/feed", params={"max_id": state.cursor,
                                              "limit": min(20, state.target - len(state.ids))})
                        response.raise_for_status()
                        updated = next_page(state, FeedPage.model_validate(response.json()))
                    except (ValueError, httpx.HTTPError) as exc:
                        retry_header = exc.response.headers.get("retry-after", "") if isinstance(exc, httpx.HTTPStatusError) else ""
                        backoff = min(300, backoff * 2)
                        delay = max(backoff, int(retry_header) if retry_header.isdecimal() and len(retry_header) <= 6 else 0)
                        logging.warning("Historical feed deferred for %d seconds (%s)", delay, type(exc).__name__)
                        next_page_at = now + delay
                    else:
                        fresh = updated.ids[len(state.ids):]
                        save_state(cfg, updated.model_dump())
                        state = updated
                        submit_posts(store, fresh)
                        backoff = 30
                        next_page_at = time.monotonic() + 4
                wake_at = min(next_report, next_page_at) if state.more else next_report
                stop.wait(max(0, wake_at - time.monotonic()))
        finally:
            stop.set()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["run", "status"])
    parser.add_argument("--target", type=int, default=500)
    parser.add_argument("--before")
    parser.add_argument("--workers", type=int, default=4)
    parser.add_argument("--state-dir", type=Path, default=Path("data/post-history"))
    args = parser.parse_args()
    if not 0 <= args.workers <= 12 or not 1 <= args.target <= 10000:
        parser.error("Use 0–12 supplemental workers and a target of 1–10,000 posts")
    cfg = Config(api="http://127.0.0.1:8787", state_dir=args.state_dir)
    load_environment()
    store = ReviewQueue(get_settings().cache_path, work_seconds=360, lock_timeout=10)
    if args.action == "status":
        path = cfg.state_dir / "state.json"
        if not path.exists():
            print(json.dumps({"collected": 0, "started": False}))
            return
        state = History.model_validate_json(path.read_bytes())
        print(json.dumps(report(state, inventory(store, state)[0])))
        return
    stop = threading.Event()
    for sig in (signal.SIGTERM, signal.SIGINT):
        signal.signal(sig, lambda *_: stop.set())
    def record(cards, usage):
        print(json.dumps({"final_review_cards": cards, "input_tokens": usage.get("input_tokens"),
                          "output_tokens": usage.get("output_tokens")}), flush=True)

    with runner_lock(cfg), httpx.Client(base_url=cfg.api, http2=False, trust_env=False, timeout=65) as client, \
            closing(BatchedEditor(record, parallel=3)) as editor:
        state = read_history(cfg, store, args.target, args.before)
        run(cfg, store, state, client, stop, args.workers, editor)


if __name__ == "__main__":
    main()
