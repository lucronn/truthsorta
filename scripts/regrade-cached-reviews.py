#!/usr/bin/env python3
"""Regrade saved evidence only; network connections are disabled in this process."""
import argparse
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import socket
import sqlite3
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))


def post_input(post):
    from app.review_models import ReviewRequest
    account = post.get("account") or {}
    context = (f"Author: @{account['acct']}. " if account.get("acct") else "")
    context += f"Posted: {post['created_at']}. " if post.get("created_at") else ""
    attachments = post.get("media_attachments") or []
    images = list(dict.fromkeys(m.get("url") or m.get("preview_url") for m in attachments
                               if m.get("type") == "image" and (m.get("url") or m.get("preview_url") or "").startswith("https:")))[:4]
    return ReviewRequest(text=post.get("content_text", ""), context=context,
                         image_urls=images, item_type="post", media_present=bool(attachments))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply", action="store_true", help="Save derived grades; otherwise preview only")
    parser.add_argument("--feed-snapshot", type=Path, action="append", default=[])
    parser.add_argument("--output", type=Path, default=ROOT / "data/regrades/impact-v2.json")
    args = parser.parse_args()
    from app.settings import load_environment, get_settings
    load_environment()
    from pydantic import ValidationError
    from app.cache import cache_key
    from app.harm import _LEVEL_THRESHOLDS
    from app.harm_composition import POLICY_VERSION, compose_harm, composed_harm, speaker_context
    from app.models import HARM_ORDINAL, HarmScore
    from app.review import review_key
    from app.review_models import FactReview, ReviewRequest

    original_connect = socket.socket.connect
    def offline(sock, address):
        if sock.family in (socket.AF_INET, socket.AF_INET6):
            raise RuntimeError("Network access is forbidden during saved-evidence regrading")
        return original_connect(sock, address)
    socket.socket.connect = offline

    contexts = {}
    for path in args.feed_snapshot:
        for post in json.loads(path.read_text()).get("posts", []):
            body = post_input(post)
            contexts[review_key(body)] = (body, post.get("id"))
    corpus = json.loads((ROOT / "tests/fixtures/contextual_harm_eval.json").read_text())
    evaluation_keys = {review_key(ReviewRequest(text=c["text"], context=c.get("context", ""),
                                              related_comments=c.get("related_comments", []), item_type="comment")) for c in corpus}
    cfg = get_settings()
    with sqlite3.connect(f"file:{cfg.cache_path}?mode=ro", uri=True) as db:
        rows = db.execute("SELECT key,payload,completed_at,generation FROM results WHERE kind='sourced-review'").fetchall()
        old_compositions = dict(db.execute("SELECT key,payload FROM results WHERE kind='composed-harm'").fetchall())
    results, legacy, evaluation = [], 0, 0
    for key, payload, completed_at, generation in rows:
        if key in evaluation_keys:
            evaluation += 1
            continue
        try:
            fact = FactReview.model_validate_json(payload, strict=True)
        except ValidationError:
            legacy += 1
            continue
        body, post_id = contexts.get(key, (None, None))
        speaker = speaker_context(body, fact)
        direct = fact.content_harm
        content = HarmScore(level=direct.level, score=direct.score, ordinal=HARM_ORDINAL[direct.level],
                            categories=direct.categories, rationale=direct.rationale, engine="agent", model=fact.model, cached=True)
        old_key = cache_key("composed-harm", {
            "policy": "factuality-v1", "points": {"disputed": 25, "mixed": 10},
            "thresholds": [(score, name) for score, _, name in _LEVEL_THRESHOLDS],
        }, {"content": content.model_dump(exclude={"cached"}), "fact": fact.model_dump(exclude={"cached", "latency_ms"})})
        previous = json.loads(old_compositions[old_key])["harm"]["score"] if old_key in old_compositions else None
        grade = composed_harm(content, fact, speaker) if args.apply else compose_harm(content, fact, speaker)
        results.append({"source_key": key, "post_id": post_id, "summary": fact.summary,
                        "source_digest": hashlib.sha256(payload.encode()).hexdigest(), "source_generation": generation,
                        "source_completed_at": completed_at, "source_checked_at": fact.checked_at,
                        "old_score": previous, "score": grade.harm.score, "level": grade.harm.level,
                        "role": speaker.role, "evidence_status": grade.composition.evidence_status,
                        "cached": grade.harm.cached, "composition": grade.composition.model_dump()})
    with sqlite3.connect(f"file:{cfg.cache_path}?mode=ro", uri=True) as db:
        for row in results:
            payload, completed_at, generation = db.execute("SELECT payload,completed_at,generation FROM results WHERE key=?", (row["source_key"],)).fetchone()
            if (hashlib.sha256(payload.encode()).hexdigest(), completed_at, generation) != (row["source_digest"], row["source_completed_at"], row["source_generation"]):
                raise RuntimeError("Saved evidence changed during the regrade; inspect the concurrent refresh before proceeding")
    report = {"policy": POLICY_VERSION, "applied": args.apply, "regraded_at": datetime.now(timezone.utc).isoformat(),
              "regraded": len(results), "presidential": sum(r["role"] == "us_president" for r in results),
              "legacy_preserved": legacy, "evaluation_records_skipped": evaluation, "network_calls": 0,
              "source_records_unchanged": True, "rows": results}
    args.output.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    args.output.write_text(json.dumps(report, indent=2))
    args.output.chmod(0o600)
    print(json.dumps({k: v for k, v in report.items() if k != "rows"}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
