#!/usr/bin/env python3
"""Audit and repair saved review anchors. Default operation is an offline dry run."""
import argparse
from collections import Counter
import json
import os
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from pydantic import ValidationError

from app.cache import SCHEMA_VERSION, cache_key
from app.christlike import christian_alignment
from app.review_corrections import correct_review_attribution, repair_checked_anchor
from app.review_evidence import VIOLENCE, anchor_findings, clean_review_input, needs_highlight_recheck
from app.review_models import FactReview, ReviewRequest
from app.review_registry import ReviewRegistry, input_key
from app.text import clean_text


def move_alias(db, before, after):
    if before != after:
        db.execute("""INSERT OR IGNORE INTO review_aliases(input_key,result_key)
            SELECT ?,result_key FROM review_aliases WHERE input_key=?""", (after, before))


def repair(store: ReviewRegistry, *, apply: bool = False, only: str | None = None) -> dict:
    counts = Counter()
    retry = []
    with store._connection(write=apply) as db:
        rows = db.execute("""SELECT o.item_id, o.input_json AS observed, b.input_json AS saved,
            b.input_key AS bound_key, b.result_key, d.input_key AS display_key, d.payload AS display
            FROM observed_items o LEFT JOIN item_reviews b USING(item_id) LEFT JOIN item_display d USING(item_id)
            WHERE (? IS NULL OR o.item_id=?)""", (only, only)).fetchall()
        for row in rows:
            counts["observed"] += 1
            try:
                observed = ReviewRequest.model_validate_json(row["observed"])
                saved = ReviewRequest.model_validate_json(row["saved"]) if row["saved"] else None
            except ValidationError:
                counts["invalid_inputs"] += 1
                continue

            item_id = row["item_id"]
            clean_observed = clean_review_input(observed)
            old_observed_key, observed_key = input_key(observed), input_key(clean_observed)
            if observed != clean_observed:
                counts["cleaned_observed_inputs"] += 1
                if apply:
                    db.execute("UPDATE observed_items SET input_json=? WHERE item_id=?",
                               (clean_observed.model_dump_json(), item_id))
                    move_alias(db, old_observed_key, observed_key)
            if row["display"]:
                display = json.loads(row["display"])
                clean_display = clean_text(display["content_text"])
                display_key = observed_key if row["display_key"] == old_observed_key else row["display_key"]
                if clean_display != display["content_text"] or display_key != row["display_key"]:
                    counts["cleaned_display_rows"] += 1
                    if apply:
                        display["content_text"] = clean_display
                        db.execute("UPDATE item_display SET input_key=?,payload=? WHERE item_id=?",
                                   (display_key, json.dumps(display, ensure_ascii=False), item_id))

            if saved:
                old_saved_key = input_key(saved)
                if old_saved_key != row["bound_key"]:
                    counts["invalid_bindings"] += 1
                    continue
                body = clean_review_input(saved)
                digest = input_key(body)
                if body != saved:
                    counts["cleaned_saved_inputs"] += 1
                    if apply:
                        db.execute("UPDATE item_reviews SET input_key=?,input_json=? WHERE item_id=?",
                                   (digest, body.model_dump_json(), item_id))
                        move_alias(db, old_saved_key, digest)
            else:
                body, digest = clean_observed, observed_key

            key = row["result_key"]
            if not key:
                alias = db.execute("SELECT result_key FROM review_aliases WHERE input_key=?",
                                   (old_observed_key,)).fetchone()
                key = alias["result_key"] if alias else None
            if not key:
                continue
            stored = db.execute("""SELECT * FROM results WHERE key=? AND kind='sourced-review'
                                   AND schema_version=?""", (key, SCHEMA_VERSION)).fetchone()
            if not stored:
                counts["missing_results"] += 1
                continue
            try:
                fact = FactReview.model_validate_json(stored["payload"], strict=True)
            except ValidationError:
                counts["invalid_results"] += 1
                continue
            counts["saved_reviews_checked"] += 1
            repaired = anchor_findings(body, repair_checked_anchor(body, fact))
            if repaired != fact:
                counts["reanchored_reviews"] += 1
                if apply:
                    payload = repaired.model_dump_json()
                    revision = cache_key("anchored-review", {"version": 1},
                                         {"prior": key, "generation": stored["generation"], "payload": payload})
                    db.execute("INSERT OR IGNORE INTO results VALUES(?,?,?,?,?,?)",
                               (revision, "sourced-review", payload, 1, stored["completed_at"], SCHEMA_VERSION))
                    db.execute("INSERT OR IGNORE INTO review_history VALUES(?,?,?,?)",
                               (key, stored["generation"], stored["payload"], stored["completed_at"]))
                    db.execute("UPDATE item_reviews SET result_key=? WHERE item_id=? AND result_key=?",
                               (revision, item_id, key))
                    db.execute("UPDATE review_aliases SET result_key=? WHERE input_key=? AND result_key=?",
                               (revision, digest, key))
            rendered = correct_review_attribution(saved or observed, repaired)
            if digest == observed_key and needs_highlight_recheck(body, rendered):
                retry.append(item_id)
            if rendered == repaired and any(f.status == "identified" and f.category in VIOLENCE for f in rendered.content_harm.findings):
                teaching = christian_alignment(body, rendered)
                if any(s.behavior == "Promoting violence or intimidation" for s in teaching.signals):
                    counts["grounded_violence_comparisons"] += 1
    return {"mode": "apply" if apply else "audit", **counts, "needs_recheck": retry}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cache", type=Path, default=ROOT / "data/agent-cache.sqlite3")
    parser.add_argument("--item-id", help="Limit the audit to one observed item")
    parser.add_argument("--apply", action="store_true", help="Write cleaned inputs and anchored review revisions")
    parser.add_argument("--retry-unmatched", action="store_true", help="Recheck only unresolved anchors using the configured provider")
    args = parser.parse_args()
    if not args.cache.is_file():
        parser.error("The selected cache does not exist.")
    if args.retry_unmatched and not args.apply:
        parser.error("--retry-unmatched requires --apply.")
    store = ReviewRegistry(args.cache)
    report = repair(store, apply=args.apply, only=args.item_id)
    if args.retry_unmatched and report["needs_recheck"]:
        from app.errors import ServiceError
        from app.review import fact_review
        from app.settings import get_settings, load_environment

        load_environment()
        os.environ["AGENT_CACHE_PATH"] = str(args.cache.resolve())
        get_settings.cache_clear()
        retries = {}
        for item_id in report["needs_recheck"]:
            body = store.observed(item_id).model_copy(update={"use_cache": False, "regrade_only": False})
            try:
                fact_review(body)
                retries[item_id] = "completed"
            except ServiceError as exc:
                retries[item_id] = exc.code
        report["rechecks"] = retries
        report["needs_recheck"] = [item for item in report["needs_recheck"] if retries[item] != "completed"]
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
