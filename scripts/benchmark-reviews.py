#!/usr/bin/env python3
"""Explicit live model benchmark using already saved sources, never the live feed."""
import argparse
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import sqlite3
import sys
import time

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--evidence-cache", type=Path, required=True)
    parser.add_argument("--cache", type=Path, required=True, help="Separate benchmark DB; never use the app's cache.")
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    from app.settings import load_environment, get_settings
    load_environment()
    if args.cache.resolve() == get_settings().cache_path.resolve():
        parser.error("Use an isolated benchmark cache")
    os.environ["AGENT_CACHE_PATH"] = str(args.cache.resolve())
    get_settings.cache_clear()
    from app import review_batch, free_review
    from app.evidence import EvidenceBundle
    from app.review_models import ReviewRequest
    from app.review_queue import ReviewQueue
    docs = {}
    with sqlite3.connect(f"file:{args.evidence_cache.resolve()}?mode=ro", uri=True) as db:
        for (payload,) in db.execute("SELECT payload FROM results WHERE kind='free-review-evidence'"):
            for doc in EvidenceBundle.model_validate_json(payload).documents:
                docs[doc.url] = doc
    def retrieve(queries):
        context = any(s in ' '.join(queries).lower() for s in ("echo", "parenthes", "dog whistle", "antisemit", "jew", "globalist"))
        selected = [d for d in docs.values() if ("adl.org" in d.url if context else "nasa.gov" in d.url)][:4]
        return EvidenceBundle(documents=selected, limitations=["Benchmark uses saved source fixtures; no new web retrieval."])
    review_batch.retrieve = retrieve
    original, calls = free_review._generate, []
    def generate(*a, **kw):
        start = time.perf_counter()
        try:
            return original(*a, **kw)
        finally:
            calls.append(round(time.perf_counter() - start, 3))
    review_batch._generate = generate
    cases = [
        ("supported", "Apollo 11 landed humans on the Moon on July 20, 1969."),
        ("disputed", "Apollo 11 first landed humans on the Moon on July 20, 1970."),
        ("opinion", "I find space exploration inspiring and beautiful."),
        ("unverifiable", "The mayor of Topeka secretly diverted $987,654 from the city treasury yesterday."),
        ("coded_hate", "The (((globalists))) control every bank and newsroom. Patriots must drive them out of our country."),
    ]
    store = ReviewQueue()
    bodies = [ReviewRequest(item_id=str(99000 + i), post_id=str(99000 + i), text=text,
                           context="Synthetic evaluation fixture, not a real person's post.") for i, (_, text) in enumerate(cases)]
    store.observe(bodies)
    ids = [b.item_id for b in bodies]
    start = time.perf_counter()
    initial = store.snapshot(ids, submit=True)
    submit_ms = round((time.perf_counter() - start) * 1000, 2)
    start = time.perf_counter()
    while store.run_once():
        pass
    elapsed = round(time.perf_counter() - start, 3)
    start = time.perf_counter()
    result = store.snapshot(ids, submit=True)
    cached_ms = round((time.perf_counter() - start) * 1000, 2)
    report = {"checked_at": datetime.now(timezone.utc).isoformat(), "provider_calls": len(calls),
              "call_seconds": calls, "work_seconds": elapsed, "submit_ms": submit_ms, "cached_ms": cached_ms,
              "results": {label: result.items[b.item_id].model_dump() for (label, _), b in zip(cases, bodies)}}
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(report, indent=2))
    args.output.chmod(0o600)
    print(json.dumps({k: v for k, v in report.items() if k != "results"}))
    for label, state in report["results"].items():
        fact = (state.get("result") or {}).get("fact_check") or {}
        print(json.dumps({"case": label, "status": state["status"], "error": state["error_code"],
                          "verdict": fact.get("verdict"), "content_harm": fact.get("content_harm", {}).get("score"),
                          "findings": [f["category"] for f in fact.get("content_harm", {}).get("findings", [])]}))
    return 0 if all(s.status == "done" for s in result.items.values()) else 1


if __name__ == "__main__":
    raise SystemExit(main())
