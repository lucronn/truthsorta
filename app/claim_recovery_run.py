"""Durable, card-grouped recovery of previously saved public claim gaps.

The ledger is separate from the review cache. No work is performed on import.
"""
from __future__ import annotations

import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo
from contextlib import contextmanager
import fcntl
import hashlib
import json
import math
import os
import re
from pathlib import Path
import sqlite3
import time
import traceback
import logging
import uuid

OUTCOMES = frozenset({'supported', 'mixed', 'disputed', 'future_outcome', 'private_intent',
                      'missing_scope', 'insufficient_record', 'no_documents', 'context_retained', 'superseded', 'retry'})
UNRESOLVED = ('no_documents', 'insufficient_record')


class Ledger:
    """A claim identity survives index changes and groups work by post."""
    def __init__(self, directory):
        self.directory = Path(directory)
        self.directory.mkdir(mode=0o700, parents=True, exist_ok=True)
        self.path = self.directory / 'claims.sqlite3'
        with self.connection() as db:
            db.executescript('''
                CREATE TABLE IF NOT EXISTS claims (
                    identity TEXT PRIMARY KEY, post_id TEXT NOT NULL, claim_index INTEGER NOT NULL,
                    result_key TEXT NOT NULL, generation INTEGER NOT NULL, state TEXT NOT NULL,
                    outcome TEXT, attempts INTEGER NOT NULL DEFAULT 0, retry_at REAL NOT NULL DEFAULT 0,
                    updated_at REAL NOT NULL, first_seen REAL NOT NULL);
                CREATE INDEX IF NOT EXISTS claim_ready ON claims(state,retry_at,post_id);
                CREATE TABLE IF NOT EXISTS usage (at REAL NOT NULL, cards INTEGER NOT NULL,
                    input_tokens INTEGER NOT NULL, cached_tokens INTEGER NOT NULL, output_tokens INTEGER NOT NULL);
                CREATE TABLE IF NOT EXISTS metadata (key TEXT PRIMARY KEY,value TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS events (at REAL NOT NULL, identity TEXT NOT NULL, outcome TEXT NOT NULL, error_code TEXT);
                CREATE TABLE IF NOT EXISTS election_rechecks (identity TEXT PRIMARY KEY, year INTEGER NOT NULL, scheduled_at REAL NOT NULL);
            ''')
            if 'error_code' not in {row['name'] for row in db.execute('PRAGMA table_info(events)')}:
                db.execute('ALTER TABLE events ADD COLUMN error_code TEXT')
            if 'last_evidence_epoch' not in {row['name'] for row in db.execute('PRAGMA table_info(claims)')}:
                db.execute("ALTER TABLE claims ADD COLUMN last_evidence_epoch TEXT NOT NULL DEFAULT 'initial'")
                # Legacy runs used random epochs. Associate their completed rows with
                # the currently retained seed contents when upgrading the ledger.
                epoch = seed_epoch(self.seeds())
                db.execute("UPDATE claims SET last_evidence_epoch=? WHERE state='done'", (epoch,))
                db.execute("INSERT INTO metadata VALUES('evidence_epoch',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", (epoch,))

    @contextmanager
    def connection(self):
        db = sqlite3.connect(self.path, timeout=30)
        db.row_factory = sqlite3.Row
        try:
            yield db
            db.commit()
        except BaseException:
            db.rollback()
            raise
        finally:
            db.close()

    @contextmanager
    def lock(self):
        with (self.directory / 'run.lock').open('a') as f:
            try:
                fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                raise RuntimeError('another recovery runner holds the state lock') from None
            try:
                yield
            finally:
                fcntl.flock(f, fcntl.LOCK_UN)

    @property
    def evidence_epoch(self):
        with self.connection() as db:
            row = db.execute("SELECT value FROM metadata WHERE key='evidence_epoch'").fetchone()
            return row[0] if row else 'initial'

    def reconcile_seeds(self):
        # Called under the runner lock to recover an interrupted file replacement.
        epoch = seed_epoch(self.seeds())
        with self.connection() as db:
            db.execute("INSERT INTO metadata VALUES('evidence_epoch',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", (epoch,))
        return epoch

    def save_seeds(self, documents):
        # Union by source URL and exact text; retrieval dates do not define new evidence.
        existing = self.seeds()
        unique = {(doc.url, hashlib.sha256(doc.text.encode('utf-8')).hexdigest()): doc for doc in existing}
        for doc in documents:
            key = (doc.url, hashlib.sha256(doc.text.encode('utf-8')).hexdigest())
            unique.setdefault(key, doc)
        merged = [unique[key] for key in sorted(unique)]
        epoch = seed_epoch(merged)
        target = self.directory / 'seeds.jsonl'
        temporary = self.directory / ('seeds.' + uuid.uuid4().hex + '.tmp')
        try:
            fd = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            with os.fdopen(fd, 'w', encoding='utf-8') as f:
                for doc in merged:
                    f.write(doc.model_dump_json() + '\n')
            os.replace(temporary, target)
            with self.connection() as db:
                db.execute("INSERT INTO metadata VALUES('evidence_epoch',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", (epoch,))
        finally:
            temporary.unlink(missing_ok=True)
        return epoch

    def seeds(self):
        path = self.directory / 'seeds.jsonl'
        return load_seeds(path) if path.exists() else []

    def record(self, cards, usage, **_):
        with self.connection() as db:
            db.execute('INSERT INTO usage VALUES(?,?,?,?,?)', (time.time(), cards,
                usage.get('input_tokens', 0), (usage.get('input_tokens_details') or {}).get('cached_tokens', 0),
                usage.get('output_tokens', 0)))

    def recover_interrupted(self):
        # Do not immediately resubmit a crashed cohort; leave a durable cooldown.
        now = time.time()
        with self.connection() as db:
            db.execute("UPDATE claims SET state='retry',retry_at=?,updated_at=? WHERE state='working'", (now + 60, now))
            db.execute("UPDATE claims SET state='retry',updated_at=? WHERE state='exhausted'", (now,))

    def sync(self, candidates, identity_fn, post_filter=None):
        now = time.time()
        current = set()
        with self.connection() as db:
            for body, key, generation, fact, indexes in candidates:
                for index in indexes:
                    ident = identity_fn(body, fact, index)
                    if not isinstance(ident, str):
                        ident = json.dumps(ident, sort_keys=True, separators=(',', ':'), ensure_ascii=False)
                    current.add(ident)
                    previous = db.execute('SELECT state,result_key,generation FROM claims WHERE identity=?', (ident,)).fetchone()
                    if previous is None:
                        db.execute('INSERT INTO claims(identity,post_id,claim_index,result_key,generation,state,outcome,attempts,retry_at,updated_at,first_seen) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
                                   (ident, str(body.item_id), index, key, generation, 'pending', None, 0, 0, now, now))
                    else:
                        state = previous['state']
                        # A superseded claim may still exist in the fresh card. It is eligible again.
                        if state == 'withdrawn' or (state == 'superseded' and (key != previous['result_key'] or generation != previous['generation'])):
                            state = 'pending'
                            db.execute('UPDATE claims SET outcome=NULL,retry_at=0 WHERE identity=?', (ident,))
                        db.execute('UPDATE claims SET post_id=?,claim_index=?,result_key=?,generation=?,state=?,updated_at=? WHERE identity=?',
                                   (str(body.item_id), index, key, generation, state, now, ident))
            # Only invalidate rows within the selected scan; never invalidate another cohort.
            query = "SELECT identity,post_id,state FROM claims WHERE state IN ('pending','retry','working','exhausted','superseded')"
            for row in db.execute(query).fetchall():
                if (post_filter is None or row['post_id'] in post_filter) and row['identity'] not in current:
                    db.execute("UPDATE claims SET state='withdrawn',updated_at=? WHERE identity=?", (now, row['identity']))
            db.execute("INSERT INTO metadata VALUES('last_scope',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                       (json.dumps({'posts': sorted({str(c[0].item_id) for c in candidates}), 'claims': len(current), 'at': now}),))
        return current

    def retry_unresolved(self, post_filter=None, current=None):
        epoch = self.evidence_epoch
        with self.connection() as db:
            rows = db.execute("SELECT identity,post_id,last_evidence_epoch FROM claims WHERE state='done' AND outcome IN (?,?)", UNRESOLVED).fetchall()
            for row in rows:
                if (post_filter is None or row['post_id'] in post_filter) and (current is None or row['identity'] in current) and row['last_evidence_epoch'] != epoch:
                    db.execute("UPDATE claims SET state='pending',outcome=NULL,attempts=0,retry_at=0,updated_at=? WHERE identity=?", (time.time(), row['identity']))

    def retry_elapsed_elections(self, candidates, identity_fn, as_of=None):
        from .claim_research_terra import _elapsed_election_prediction
        as_of = as_of or datetime.now(ZoneInfo('America/New_York')).date()
        with self.connection() as db:
            for body, _, _, fact, indexes in candidates:
                posted = re.search(r'(?:^| )Posted: (\d{4}-\d{2}-\d{2})T', body.context)
                try:
                    post_date = date.fromisoformat(posted.group(1)) if posted else None
                except ValueError:
                    post_date = None
                if post_date is None:
                    continue
                for i in indexes:
                    claim = fact.claims[i].claim
                    years = set(re.findall(r'\b20\d{2}\b', claim))
                    if len(years) != 1 or not re.search(r'\b(?:will|predicts?|expects?|going to)\b.{0,100}\b(?:win|wins|lose|loses|defeat|defeats|be elected)\b', claim, re.I):
                        continue
                    if not _elapsed_election_prediction(body, claim, as_of):
                        continue
                    year = int(next(iter(years)))
                    november_first = date(year, 11, 1)
                    election_day = november_first + timedelta(days=(-november_first.weekday()) % 7 + 1)
                    if post_date >= election_day:
                        continue
                    ident = identity_fn(body, fact, i)
                    row = db.execute('SELECT state,outcome FROM claims WHERE identity=?', (ident,)).fetchone()
                    if not row or row['state'] != 'done' or row['outcome'] != 'future_outcome':
                        continue
                    inserted = db.execute('INSERT OR IGNORE INTO election_rechecks VALUES(?,?,?)', (ident, year, time.time())).rowcount
                    if inserted:
                        db.execute("UPDATE claims SET state='pending',outcome=NULL,attempts=0,retry_at=0,updated_at=? WHERE identity=?", (time.time(), ident))

    def card_epoch(self, selected):
        with self.connection() as db:
            years = sorted({row[0] for _, ident in selected for row in db.execute('SELECT year FROM election_rechecks WHERE identity=?', (ident,))})
        return self.evidence_epoch + (':election:' + ','.join(map(str, years)) if years else '')

    def due(self, candidates, identity_fn, limit=None, *, reserve=True):
        now = time.time()
        with self.connection() as db:
            ready = {r['identity'] for r in db.execute("SELECT identity FROM claims WHERE state IN ('pending','retry') AND retry_at<=?", (now,))}
            cards = []
            for body, key, generation, fact, indexes in candidates:
                selected = []
                for i in indexes:
                    ident = identity_fn(body, fact, i)
                    if not isinstance(ident, str):
                        ident = json.dumps(ident, sort_keys=True, separators=(',', ':'), ensure_ascii=False)
                    if ident in ready:
                        selected.append((i, ident))
                if selected:
                    cards.append((body, key, generation, fact, selected))
                    if limit is not None and len(cards) >= limit:
                        break
            if reserve:
                for _, _, _, _, selected in cards:
                    db.executemany("UPDATE claims SET state='working',attempts=attempts+1,updated_at=? WHERE identity=?", [(now, ident) for _, ident in selected])
        return cards

    def start(self, selected):
        # Reserve only when a worker has started this card. Waiting futures remain
        # pending and cannot accrue an attempt if the process is interrupted.
        now = time.time()
        started = []
        with self.connection() as db:
            for index, ident in selected:
                updated = db.execute("UPDATE claims SET state='working',attempts=attempts+1,updated_at=? WHERE identity=? AND state IN ('pending','retry') AND retry_at<=?", (now, ident, now)).rowcount
                if updated:
                    started.append((index, ident))
        return started

    def finish(self, selected, outcomes, retry_after=0, error_code=None):
        now = time.time()
        epoch = self.evidence_epoch
        with self.connection() as db:
            for index, ident in selected:
                value = outcomes.get(index, 'retry')
                if value not in OUTCOMES:
                    value = 'retry'
                attempts = db.execute('SELECT attempts FROM claims WHERE identity=?', (ident,)).fetchone()['attempts']
                if value == 'retry':
                    state = 'retry'
                    try:
                        requested = float(retry_after or 0)
                    except (ValueError, TypeError, OverflowError):
                        requested = 0
                    if not math.isfinite(requested):
                        requested = 0
                    delay = max(requested, min(3600, 60 * 2 ** min(6, max(0, attempts - 1))))
                    due = now + delay
                    outcome = None
                elif value == 'superseded':
                    state, due, outcome = 'superseded', 0, value
                else:
                    state, due, outcome = 'done', 0, value
                db.execute('UPDATE claims SET state=?,outcome=?,retry_at=?,updated_at=?,last_evidence_epoch=? WHERE identity=?',
                           (state, outcome, due, now, epoch, ident))
                db.execute('INSERT INTO events VALUES(?,?,?,?)', (now, ident, value, error_code if value == 'retry' else None))

    def report(self, *, verbose_scope=False):
        with self.connection() as db:
            states = dict(db.execute('SELECT state,count(*) FROM claims GROUP BY state'))
            outcomes = dict(db.execute('SELECT outcome,count(*) FROM claims WHERE outcome IS NOT NULL GROUP BY outcome'))
            row = db.execute("SELECT value FROM metadata WHERE key='last_scope'").fetchone()
            usage = dict(db.execute('SELECT coalesce(sum(cards),0) cards,coalesce(sum(input_tokens),0) input_tokens,coalesce(sum(cached_tokens),0) cached_tokens,coalesce(sum(output_tokens),0) output_tokens FROM usage').fetchone())
            scope = json.loads(row[0]) if row else None
            if scope is not None:
                scope['post_count'] = len(scope['posts'])
                if not verbose_scope:
                    del scope['posts']
            events = dict(db.execute('SELECT outcome,count(*) FROM events GROUP BY outcome'))
            next_retry = db.execute("SELECT min(retry_at) FROM claims WHERE state='retry'").fetchone()[0]
            errors = dict(db.execute("SELECT error_code,count(*) FROM events WHERE error_code IS NOT NULL GROUP BY error_code"))
            active_posts = db.execute("SELECT count(DISTINCT post_id) FROM claims WHERE state='working'").fetchone()[0]
            return {'states': states, 'outcomes': outcomes, 'events': events, 'errors': errors, 'active_posts': active_posts, 'next_retry_at': next_retry, 'scope': scope, 'usage': usage}


def seed_epoch(documents):
    keys = sorted({(d.url, hashlib.sha256(d.text.encode('utf-8')).hexdigest()) for d in documents})
    if not keys:
        return 'initial'
    return hashlib.sha256(json.dumps(keys, ensure_ascii=False, separators=(',', ':')).encode('utf-8')).hexdigest()


def load_seeds(path):
    from .evidence import EvidenceDocument
    if not path:
        return []
    with open(path, encoding='utf-8') as f:
        return [EvidenceDocument.model_validate_json(line) for line in f if line.strip()]


def run_cohort(ledger, store, candidates, identity_fn, processor, session, editor, *, limit=None, workers=6, cards=None):
    if cards is None:
        cards = ledger.due(candidates, identity_fn, limit, reserve=False)
    def work(card):
        body, key, generation, fact, selected = card
        selected = ledger.start(selected)
        if not selected:
            return {}, 0, None, selected
        try:
            from .budget import work_budget
            class CardLedger:
                evidence_epoch = ledger.card_epoch(selected)
                def __getattr__(self, name):
                    return getattr(ledger, name)
            with work_budget(840):
                results = processor(store, session, editor, body, key, generation, fact,
                                    tuple(i for i, _ in selected), ledger=CardLedger())
                return results, getattr(results, "retry_after", 0), getattr(results, "error_code", None), selected
        except Exception as exc:
            from .errors import ServiceError
            if isinstance(exc, ServiceError):
                code = exc.code
            else:
                frame = traceback.extract_tb(exc.__traceback__)[-1]
                logging.error("Claim recovery %s failed with %s in %s:%s", body.item_id,
                              type(exc).__name__, Path(frame.filename).name, frame.lineno)
                code = 'unexpected_error'
            return {}, getattr(exc, 'retry_after', 0) or 0, code, selected
    with ThreadPoolExecutor(max_workers=workers, thread_name_prefix='claim-recovery') as pool:
        futures = {pool.submit(work, card): card for card in cards}
        for future in as_completed(futures):
            card = futures[future]
            outcomes, delay, code, selected = future.result()
            ledger.finish(selected, outcomes if isinstance(outcomes, dict) else {}, delay, code)
            if store is not None and selected:
                from .review import persist_published_grade
                persist_published_grade(store, card[0])
    return len(cards)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('command', choices=['run', 'status', 'audit'])
    parser.add_argument('--state-dir', required=True)
    parser.add_argument('--limit', type=int, help='maximum posts per invocation')
    parser.add_argument('--post', action='append', default=[])
    parser.add_argument('--workers', type=int, default=6)
    parser.add_argument('--verbose-scope', action='store_true', help='include post IDs in scope output')
    parser.add_argument('--seeds', help='JSONL EvidenceDocument seed file')
    parser.add_argument('--revisit', '--retry-unresolved', dest='revisit', action='store_true', help='retry no-document/insufficient findings using explicit new --seeds')
    args = parser.parse_args(argv)
    if args.limit is not None and args.limit < 1 or not 1 <= args.workers <= 8:
        parser.error('limit must be positive and workers must be between 1 and 8')
    if args.revisit and (args.command != 'run' or not args.seeds):
        parser.error('--revisit requires run and explicit --seeds')
    ledger = Ledger(args.state_dir)
    if args.command == 'status':
        print(json.dumps({'command': 'status', 'after': ledger.report(verbose_scope=args.verbose_scope)}, sort_keys=True))
        return
    from .settings import load_environment, get_openai_review_fallback
    from .review_registry import ReviewRegistry
    from .claim_recovery import scan_candidates, claim_identity, process_card
    load_environment()
    ids = set(args.post) or None
    with ledger.lock():
        ledger.reconcile_seeds()
        if args.command == 'run':
            ledger.recover_interrupted()
        store = ReviewRegistry(lease_seconds=900, lock_timeout=10)
        candidates = list(scan_candidates(store, item_ids=ids))
        current = ledger.sync(candidates, claim_identity, ids)
        before = ledger.report(verbose_scope=args.verbose_scope)
        count = 0
        if args.command == 'run':
            from .claim_research_sources import SourceSession
            from .card_review_batch import BatchedEditor
            if args.seeds:
                ledger.save_seeds(load_seeds(args.seeds))
            if args.revisit:
                ledger.retry_unresolved(ids, current)
            ledger.retry_elapsed_elections(candidates, claim_identity)
            cards = ledger.due(candidates, claim_identity, args.limit, reserve=False)
            if cards:
                session = SourceSession(store, cfg=get_openai_review_fallback(), seed_documents=ledger.seeds())
                editor = BatchedEditor(ledger.record, parallel=3, fill_seconds=1)
                try:
                    count = run_cohort(ledger, store, candidates, claim_identity, process_card, session, editor,
                                       workers=args.workers, cards=cards)
                finally:
                    editor.close()
            # Rediscover changed cards after committed work, including superseded records.
            ledger.sync(list(scan_candidates(store, item_ids=ids)), claim_identity, ids)
        print(json.dumps({'command': args.command, 'before': before, 'after': ledger.report(verbose_scope=args.verbose_scope), 'posts_submitted': count}, sort_keys=True))


if __name__ == '__main__':
    main()
