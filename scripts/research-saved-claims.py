#!/usr/bin/env python3
"""Use the bounded OpenAI route on explicitly selected saved claim reviews."""
import argparse
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from app.budget import work_budget
from app.errors import ServiceError
from app.openai_review_fallback import supplement_review
from app.review_registry import ReviewRegistry
from app.settings import get_openai_review_fallback, load_environment


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("items", nargs="+", help="Observed item IDs")
    parser.add_argument("--apply", action="store_true", help="Use quota and publish the resulting revision")
    args = parser.parse_args()
    ids = list(dict.fromkeys(args.items))
    if len(ids) > 10 or any(not i.isascii() or not i.isdecimal() or not 1 <= len(i) <= 30 for i in ids):
        parser.error("Supply up to ten numeric observed item IDs.")
    load_environment()
    if args.apply and not get_openai_review_fallback():
        parser.error("Configure the OpenAI review fallback before applying.")
    store = ReviewRegistry()
    for item_id in ids:
        try:
            body = store.observed(item_id)
            found = store.lookup(body)
            if not found:
                raise ServiceError("cached_review_missing")
            key, previous = found
            unresolved = sum(c.verdict == "unverifiable" for c in previous.value.claims)
            with work_budget(60):
                fact = supplement_review(body, previous.value) if args.apply and unresolved else previous.value
            updated = fact is not previous.value
            published = updated and store.publish_supplement(body, key, previous.generation, fact)
            fallback = fact.review_fallback
            print(json.dumps({"item_id": item_id, "previous_unresolved": unresolved,
                              "published": published, "attempted": updated,
                              "resolved_claim_indices": fallback.resolved_claim_indices if fallback else []}))
        except ServiceError as exc:
            print(json.dumps({"item_id": item_id, "error": exc.code}))


if __name__ == "__main__":
    main()
