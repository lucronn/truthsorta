#!/usr/bin/env python3
"""Explicitly opt in to paid semantic checks; ordinary tests use no network."""
import argparse
import json
import sys
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
CORPUS = ROOT / "tests/fixtures/contextual_harm_eval.json"


def grade(case, result):
    fact = result.get("fact_check") or {}
    findings = (fact.get("content_harm") or {}).get("findings", [])
    categories = {f["category"] for f in findings if f["status"] == "identified"}
    verdicts = {claim["verdict"] for claim in fact.get("claims", [])}
    failures = []
    if result.get("disposition") != case["expect"]:
        failures.append("disposition")
    if case["any_category"] and not categories.intersection(case["any_category"]):
        failures.append("missed_category")
    if categories.intersection(case["forbid"]):
        failures.append("false_positive_category")
    if case.get("any_claim_verdict") and not verdicts.intersection(case["any_claim_verdict"]):
        failures.append("missed_claim_verdict")
    if verdicts.intersection(case.get("forbid_claim_verdict", [])):
        failures.append("false_positive_claim_verdict")
    return {"id": case["id"], "passed": not failures, "failures": failures,
            "expected": case["expect"], "actual": result.get("disposition"),
            "identified_categories": sorted(categories), "claim_verdicts": sorted(verdicts), "error_code": result.get("error_code")}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--live", action="store_true", help="Allow paid model/web calls for uncached cases")
    parser.add_argument("--ids", help="Comma-separated case ids; default all")
    parser.add_argument("--workers", type=int, choices=[1, 2], default=2)
    parser.add_argument("--output", type=Path, default=ROOT / "data/evals/contextual-harm.json")
    args = parser.parse_args()
    cases = json.loads(CORPUS.read_text())
    if args.ids:
        selected = set(args.ids.split(','))
        if selected - {c['id'] for c in cases}:
            parser.error('Unknown case id')
        cases = [c for c in cases if c['id'] in selected]
    if not args.live:
        print(f"Validated {len(cases)} cases. No provider calls; use --live explicitly to evaluate the selected model.")
        return 0
    from app.settings import load_environment, get_settings
    load_environment()
    cfg = get_settings()
    from app.review import review_item, RUBRIC_VERSION
    from app.review_models import ReviewRequest
    def run(case):
        try:
            result = review_item(ReviewRequest(text=case['text'], context=case.get('context', ''),
                                              related_comments=case.get('related_comments', []), item_type='comment')).model_dump()
        except Exception:
            # Provider/storage exceptions must never print credentials or payloads.
            result = {'disposition':'unavailable','error_code':'evaluation_failed'}
        return {**grade(case, result), 'review':result}
    results = []
    with ThreadPoolExecutor(max_workers=args.workers) as pool:
        futures = [pool.submit(run, case) for case in cases]
        for future in as_completed(futures):
            row = future.result(); results.append(row)
            print(f"{row['id']}: {'PASS' if row['passed'] else 'FAIL'} {','.join(row['failures'])}", flush=True)
    report = {'model':cfg.model, 'rubric':RUBRIC_VERSION, 'checked_at':datetime.now(timezone.utc).isoformat(),
              'passed':sum(r['passed'] for r in results), 'total':len(results), 'cases':sorted(results, key=lambda r:r['id'])}
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(report, indent=2))
    print(f"{report['passed']}/{report['total']} cases passed. Report: {args.output}")
    return 0 if report['passed'] == report['total'] else 1


if __name__ == '__main__':
    raise SystemExit(main())
