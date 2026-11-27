#!/usr/bin/env python3
"""Explicit, bounded live check in an isolated cache; never processes the feed."""
import argparse
from contextlib import contextmanager
import json
import os
from pathlib import Path
import sys
import time

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--provider", choices=["gemini_free", "openrouter_free", "mercury"], required=True)
    parser.add_argument("--model", required=True)
    parser.add_argument("--text", default="Apollo 11 landed humans on the Moon on July 20, 1969.")
    parser.add_argument("--image", action="append", default=[])
    parser.add_argument("--name", default="check")
    parser.add_argument("--refresh", action="store_true", help="Explicitly retrieve sources and create a new isolated review revision.")
    args = parser.parse_args()
    from app.settings import load_environment
    load_environment()
    os.environ["REVIEW_PROVIDER"] = args.provider
    os.environ["REVIEW_MODEL"] = args.model
    os.environ["AGENT_CACHE_PATH"] = str(ROOT / "data/free-review-check.sqlite3")
    from app import free_review
    from app.review import review_item
    from app.review_models import ReviewRequest
    directory = ROOT / "data/free-review-check"
    directory.mkdir(mode=0o700, exist_ok=True)
    original = free_review._http_client
    calls, costs = [], []

    class RecordedClient:
        def __init__(self, **kwargs): self.client = original(**kwargs)
        def __enter__(self): return self
        def __exit__(self, *args): self.client.close()
        @contextmanager
        def stream(self, *args, **kwargs):
            with self.client.stream(*args, **kwargs) as response:
                calls.append(response.status_code)
                print(json.dumps({"stage_status": response.status_code}), flush=True)
                chunks = []
                iterator = response.iter_bytes
                def recorded(*a, **kw):
                    for chunk in iterator(*a, **kw):
                        chunks.append(chunk)
                        yield chunk
                response.iter_bytes = recorded
                try:
                    yield response
                finally:
                    path = directory / ("response-" + str(time.time_ns()) + ".json")
                    path.write_bytes(b"".join(chunks))
                    path.chmod(0o600)
                    try:
                        cost = json.loads(path.read_text()).get("usage", {}).get("cost")
                        if isinstance(cost, (float, int)):
                            costs.append(cost)
                    except (ValueError, TypeError):
                        pass

    free_review._http_client = RecordedClient
    started = time.monotonic()
    result = review_item(ReviewRequest(text=args.text, image_urls=args.image, use_cache=not args.refresh))
    report = {"provider": args.provider, "model": args.model, "elapsed": round(time.monotonic() - started, 1),
              "provider_calls": len(calls), "provider_statuses": calls, "error": result.error_code,
              "verdict": result.fact_check.verdict if result.fact_check else None,
              "sources": len(result.fact_check.sources) if result.fact_check else 0,
              "quotes": len(result.fact_check.evidence_quotes) if result.fact_check else 0,
              "result_model": result.fact_check.model if result.fact_check else None,
              "images_assessed": bool(result.fact_check and result.fact_check.content_harm.images_assessed),
              "harm_score": result.harm.score if result.harm else None,
              "findings": [f.category for f in result.fact_check.content_harm.findings] if result.fact_check else [],
              "reported_cost_usd": sum(costs) if costs else None,
              "cached": bool(result.fact_check and result.fact_check.cached)}
    name = "".join(c for c in args.name if c.isalnum() or c in "-_") or "check"
    path = directory / (name + ".json")
    path.write_text(json.dumps({"report": report, "result": result.model_dump()}, indent=2))
    path.chmod(0o600)
    print(json.dumps(report))
    return 0 if result.fact_check else 1


if __name__ == "__main__":
    sys.exit(main())
