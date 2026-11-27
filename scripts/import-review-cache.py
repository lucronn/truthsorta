#!/usr/bin/env python3
"""Bind compatible cached assessments to saved feed IDs, entirely offline."""
import argparse
import json
from pathlib import Path
import socket
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))


def import_snapshot(path, *, metadata_only=False):
    from app.models import PostItem
    from app.review import review_key
    from app.review_models import FactReview
    from app.review_registry import ReviewRegistry, observed_input
    store = ReviewRegistry()
    snapshot = json.loads(Path(path).read_text())
    posts = snapshot.get("posts", [])
    if snapshot.get("post"):
        posts.append(snapshot["post"])
    items = [PostItem.model_validate(post) for post in posts]
    inputs = [observed_input(post) for post in items]
    if snapshot.get("post"):
        parent = PostItem.model_validate(snapshot["post"])
        comments = [PostItem.model_validate(comment) for comment in snapshot.get("comments", [])]
        inputs += [observed_input(comment, parent) for comment in comments]
        items += comments
    if metadata_only:
        return {"display_records": store.backfill_display(items), "network_calls": 0}
    store.observe(inputs, items)
    matched, missing, incompatible = 0, 0, 0
    from app.errors import CacheError
    for body in inputs:
        try:
            found = store.lookup(body)
            key = found[0] if found else review_key(body)
            row = found[1] if found else store.read_many([key], FactReview, "sourced-review").get(key)
        except CacheError as exc:
            if exc.code != "cache_invalid":
                raise
            incompatible += 1
            continue
        if row:
            store.remember(body, key)
            matched += 1
        else:
            missing += 1
    return {"matched": matched, "missing": missing, "incompatible_preserved": incompatible, "network_calls": 0}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("snapshots", type=Path, nargs="+")
    parser.add_argument("--metadata-only", action="store_true", help="Backfill compatible public display fields without replacing inputs or reviews")
    args = parser.parse_args()
    from app.settings import load_environment
    load_environment()
    original = socket.socket.connect
    def offline(sock, address):
        if sock.family in (socket.AF_INET, socket.AF_INET6):
            raise RuntimeError("Network access forbidden during cache import")
        return original(sock, address)
    socket.socket.connect = offline
    print(json.dumps([import_snapshot(path, metadata_only=args.metadata_only) for path in args.snapshots]))


if __name__ == "__main__":
    main()
