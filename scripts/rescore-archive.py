#!/usr/bin/env python3
"""Verify saved grades offline. Pass --apply to populate missing derived grades."""
import argparse
from collections import Counter, defaultdict
from contextlib import closing, contextmanager
import json
from pathlib import Path
import sqlite3
import sys
from typing import NamedTuple

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.budget import work_budget
from app.cache import ResultCache, SCHEMA_VERSION
from app.comment_selection import routine_reply
from app.errors import ServiceError
from app.harm_composition import POLICY_VERSION
from app.review import compose_saved_review
from app.review_corrections import correct_review_attribution, presidential_verdict
from app.review_models import FactReview, ReviewRequest
from app.review_registry import input_key, matches_item, publication_key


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


def legacy_reviews(db):
    """Resolve the same unbound aliases and item keys as the public archive."""
    rows = db.execute("""
        SELECT o.item_id, o.input_json FROM observed_items o LEFT JOIN item_reviews i USING(item_id)
        WHERE i.item_id IS NULL
    """)
    for item_id, raw in rows:
        try:
            body = ReviewRequest.model_validate_json(raw)
            digest = input_key(body)
        except (ValueError, TypeError):
            continue
        for candidate in (publication_key(body, digest), digest):
            row = db.execute("""
                SELECT key, generation FROM results WHERE kind='sourced-review' AND key=coalesce(
                    (SELECT result_key FROM review_aliases WHERE input_key=?), ?)
            """, (candidate, candidate)).fetchone()
            if row:
                yield item_id, digest, row["key"], row["generation"]
                break


class Revision(NamedTuple):
    digest: str
    key: str
    generation: int | None
    has_ledger: bool
    decisions: set | None
    legacy: bool = False


def bindings(reader, all_reviewed=False):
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
    current = {item_id: Revision(digest, key, generation, extended, outcomes.get(item_id))
               for item_id, digest, key, generation in rows}
    if all_reviewed:
        for item_id, digest, key, generation in legacy_reviews(reader.connection):
            current[item_id] = Revision(digest, key, generation, extended, outcomes.get(item_id), legacy=True)
    return current


SCORE_BANDS = ((0, "0-9"), (10, "10-24"), (25, "25-44"), (45, "45-69"),
               (70, "70-79"), (80, "80-89"), (90, "90-99"), (100, "100"))


def record_scores(counts, body, fact, grade):
    # Replay impact-v5 on the same evidence, even if no prior grade was cached.
    subtotal = correct_review_attribution(body, fact).content_harm.score + grade.factuality_risk
    previous = min(100, subtotal + int(subtotal * grade.speaker.uplift + 0.5))
    counts[f"{body.item_type}_changed"] = int(previous != grade.combined_score)
    for stage, score in (("before", previous), ("after", grade.combined_score)):
        band = next(label for minimum, label in reversed(SCORE_BANDS) if score >= minimum)
        counts[f"{body.item_type}_{stage}_{band}"] = 1


def score_summary(totals, kind):
    summary = {"changed": totals.pop(f"{kind}_changed", 0)}
    for stage in ("before", "after"):
        summary[stage] = {label: totals.pop(f"{kind}_{stage}_{label}", 0) for _, label in SCORE_BANDS}
    summary["verified"] = sum(summary["after"].values())
    return summary


def check_item(item_id, reader, writer, all_reviewed, revision):
    if revision.legacy:
        row = reader.connection.execute("""
            SELECT o.input_json, ? AS input_key, r.kind, r.payload, r.schema_version
            FROM observed_items o JOIN results r ON r.key=? WHERE o.item_id=?
        """, (revision.digest, revision.key, item_id)).fetchone()
    else:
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
    if not (all_reviewed or body.presidential_post or fact.verdict == "unverifiable"
            or any(c.verdict == "unverifiable" for c in fact.claims)):
        return Counter()
    if not matches_item(body, fact):
        return Counter(invalid_binding=1)
    if all_reviewed and body.item_type == "comment" and (
        fact.provider == "local" or routine_reply(body.text, has_media=body.media_present or bool(body.image_urls))
    ):
        return Counter(skipped_routine=1)
    if all_reviewed and not fact.claims and presidential_verdict(body, fact).fact_check_status == "insufficient_evidence":
        return Counter(skipped_unpublished=1)

    counts = Counter(selected=1)
    # The public read path derives a transient score on a miss. Only a persisted
    # composition at the exact current key has a grading timestamp on this path.
    review = compose_saved_review(body, fact, persist_grade=bool(writer), grade_store=writer or reader)
    if writer and review.harm_composition and not review.harm_composition.cached:
        counts["written"] += 1
        review = compose_saved_review(body, fact, persist_grade=False, grade_store=reader)
    grade = review.harm_composition
    if not grade or not review.fact_check or not review.harm:
        counts["missing_assessment"] += 1
        return counts
    claims = review.fact_check.claims
    expected = [i for i, claim in review.fact_check.material_claims() if claim.verdict == "unverifiable"]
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
        if all_reviewed:
            record_scores(counts, body, fact, grade)
    return counts


def rescore(path, *, apply=False, all_reviewed=False):
    path = Path(path).absolute()
    if path.is_symlink() or not path.is_file():
        raise ValueError("Choose an existing archive database")
    with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)) as db:
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA query_only=ON")
        reader = GradeReader(path, db)
        current = bindings(reader, all_reviewed)
        writer = ResultCache(path) if apply else None
        previous, results = {}, {}
        for _ in range(4):
            for item_id, revision in current.items():
                if previous.get(item_id) == revision:
                    continue
                try:
                    with work_budget(10):
                        results[item_id] = check_item(item_id, reader, writer, all_reviewed, revision)
                except ServiceError as error:
                    results[item_id] = Counter({error.code: 1})
                except ValueError:
                    results[item_id] = Counter(invalid_record=1)
            previous, current = current, bindings(reader, all_reviewed)
            if previous == current:
                break
        else:
            raise RuntimeError("The archive is still changing. Rerun to verify the latest revisions.")

        legacy = sum(revision.legacy for revision in current.values())
        totals = Counter(bound=len(current) - legacy, selected=0, written=0, verified=0, verified_claims=0,
                         post_claims=0, comment_claims=0, lie=0, unsupported=0)
        failures = []
        for item_id in current:
            counts = results[item_id]
            totals.update(counts)
            if counts and not (counts["verified"] or counts["skipped_routine"] or counts["skipped_unpublished"]):
                failures.append(item_id)
        totals["unbound_items"] = db.execute("""
            SELECT count(*) FROM observed_items o LEFT JOIN item_reviews i USING(item_id)
            WHERE i.item_id IS NULL
        """).fetchone()[0]
        totals["unbound_results"] = db.execute("""
            SELECT count(*) FROM results WHERE kind='sourced-review'
            AND key NOT IN (SELECT result_key FROM item_reviews)
        """).fetchone()[0]
        summary = {}
        if all_reviewed:
            summary = dict(baseline="impact-v5", legacy=legacy, posts=score_summary(totals, "post"),
                           comments=score_summary(totals, "comment"))
            totals.setdefault("skipped_routine", 0)
            totals.setdefault("skipped_unpublished", 0)
        return dict(totals, **summary, policy=POLICY_VERSION, failed=len(failures), failed_ids=failures[:10])


def offline(event, args):
    if event in {"socket.connect", "socket.getaddrinfo", "socket.sendto"}:
        raise RuntimeError("Archive scoring cannot access the network")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--database", type=Path, required=True)
    parser.add_argument("--apply", action="store_true", help="Write derived grades before verification")
    parser.add_argument("--all-reviewed", action="store_true",
                        help="Include every saved post and non-routine reply and compare grades with impact-v5")
    args = parser.parse_args()
    sys.addaudithook(offline)
    report = rescore(args.database, apply=args.apply, all_reviewed=args.all_reviewed)
    print(json.dumps(report, sort_keys=True))
    sys.exit(1 if report["failed"] else 0)
