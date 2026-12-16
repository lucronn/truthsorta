#!/usr/bin/env python3
"""Verify saved claim scores offline. Pass --apply to populate missing derived grades."""
import argparse
from collections import Counter, defaultdict
from contextlib import closing, contextmanager
import json
from pathlib import Path
import sqlite3
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.cache import ResultCache, SCHEMA_VERSION
from app.errors import ServiceError
from app.harm_composition import POLICY_VERSION
from app.review import compose_saved_review
from app.review_models import FactReview, ReviewRequest
from app.review_registry import input_key


class GradeReader(ResultCache):
    """Reuse the normal cache decoder without initializing or modifying a database."""

    def __init__(self, path, connection):
        self.path = path
        self.connection = connection

    @contextmanager
    def _connection(self, *, write=False):
        if write:
            raise RuntimeError("Verification is read-only")
        yield self.connection


def bindings(reader):
    # Release the WAL snapshot before grading. Revisit any new or revised bindings.
    # A research decision can change the grade without changing the saved review.
    ledger = reader.path.parent / "claim-recovery" / "claims.sqlite3"
    outcomes = defaultdict(set)
    extended = ledger.exists()
    if extended:
        with closing(sqlite3.connect(ledger.as_uri() + "?mode=ro", uri=True)) as db:
            for item_id, identity, outcome in db.execute(
                "SELECT post_id, identity, outcome FROM claims WHERE state='done'"
            ):
                outcomes[item_id].add((identity, outcome))
    rows = reader.connection.execute("""
        SELECT i.item_id, i.input_key, i.result_key, r.generation
        FROM item_reviews i LEFT JOIN results r ON r.key=i.result_key
    """)
    return {item_id: (digest, key, generation, extended, outcomes.get(item_id)) for item_id, digest, key, generation in rows}


def check_item(item_id, reader, writer):
    row = reader.connection.execute("""
        SELECT i.input_json, i.input_key, r.kind, r.payload, r.schema_version
        FROM item_reviews i LEFT JOIN results r ON r.key=i.result_key WHERE i.item_id=?
    """, (item_id,)).fetchone()
    if not row or row["kind"] != "sourced-review" or row["schema_version"] != SCHEMA_VERSION:
        return Counter(missing_source=1)
    body = ReviewRequest.model_validate_json(row["input_json"])
    if body.item_id != item_id or input_key(body) != row["input_key"]:
        return Counter(invalid_binding=1)
    fact = FactReview.model_validate_json(row["payload"], strict=True)
    if not (body.presidential_post or fact.verdict == "unverifiable"
            or any(c.verdict == "unverifiable" for c in fact.claims)):
        return Counter()

    counts = Counter(selected=1)
    if writer:
        saved = compose_saved_review(body, fact, grade_store=writer)
        if saved.harm_composition and not saved.harm_composition.cached:
            counts["written"] += 1
    # The public read path derives a transient score on a miss. Only a persisted
    # composition at the exact current key has a grading timestamp on this path.
    review = compose_saved_review(body, fact, persist_grade=False, grade_store=reader)
    grade = review.harm_composition
    if not grade or not review.fact_check or not review.harm:
        counts["missing_assessment"] += 1
        return counts
    claims = review.fact_check.claims
    expected = [i for i, claim in enumerate(claims) if claim.verdict == "unverifiable"]
    counts[f"{body.item_type}_claims"] += len(expected)
    if not claims and review.fact_check.verdict == "unverifiable":
        counts["no_extracted_claim"] += 1
    if not grade.graded_at or grade.policy_version != POLICY_VERSION:
        counts["missing_grade"] += 1
        return counts
    recomputed = compose_saved_review(body, fact, persist_grade=False, archive_path=reader.path)
    if (grade.status != "complete" or grade.combined_score != review.harm.score
          or grade.model_copy(update={"graded_at": None}) != recomputed.harm_composition
          or review.harm != recomputed.harm
          or sorted(r.claim_index for r in grade.claim_risks) != expected
          or any(r.points <= 0 or r.editorial_label not in {"lie", "unsupported"} for r in grade.claim_risks)):
        counts["invalid_grade"] += 1
    else:
        counts["verified"] += 1
        counts["verified_claims"] += len(expected)
        counts.update(r.editorial_label for r in grade.claim_risks)
    return counts


def rescore(path, *, apply=False):
    path = Path(path).absolute()
    if path.is_symlink() or not path.is_file():
        raise ValueError("Choose an existing archive database")
    with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)) as db:
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA query_only=ON")
        reader = GradeReader(path, db)
        current = bindings(reader)
        writer = ResultCache(path) if apply else None
        previous, results = {}, {}
        for _ in range(4):
            for item_id, revision in current.items():
                if previous.get(item_id) == revision:
                    continue
                try:
                    results[item_id] = check_item(item_id, reader, writer)
                except ServiceError as error:
                    results[item_id] = Counter({error.code: 1})
                except ValueError:
                    results[item_id] = Counter(invalid_record=1)
            previous, current = current, bindings(reader)
            if previous == current:
                break
        else:
            raise RuntimeError("The archive is still changing. Rerun to verify the latest revisions.")

        totals = Counter(bound=len(current), selected=0, written=0, verified=0, verified_claims=0,
                         post_claims=0, comment_claims=0, lie=0, unsupported=0)
        failures = []
        for item_id in current:
            counts = results[item_id]
            totals.update(counts)
            if counts and not counts["verified"]:
                failures.append(item_id)
        totals["unbound_items"] = db.execute("""
            SELECT count(*) FROM observed_items o LEFT JOIN item_reviews i USING(item_id)
            WHERE i.item_id IS NULL
        """).fetchone()[0]
        totals["unbound_results"] = db.execute("""
            SELECT count(*) FROM results WHERE kind='sourced-review'
            AND key NOT IN (SELECT result_key FROM item_reviews)
        """).fetchone()[0]
        return dict(totals, policy=POLICY_VERSION, failed=len(failures), failed_ids=failures[:10])


def offline(event, args):
    if event in {"socket.connect", "socket.getaddrinfo", "socket.sendto"}:
        raise RuntimeError("Archive scoring cannot access the network")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--database", type=Path, required=True)
    parser.add_argument("--apply", action="store_true", help="Write derived grades before verification")
    args = parser.parse_args()
    sys.addaudithook(offline)
    report = rescore(args.database, apply=args.apply)
    print(json.dumps(report, sort_keys=True))
    sys.exit(1 if report["failed"] else 0)
