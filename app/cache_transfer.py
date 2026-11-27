"""Offline, insert-only transfer of completed reviews between owned deployments."""
from __future__ import annotations

import argparse
import json
from pathlib import Path
import sqlite3

from .review_registry import ReviewRegistry


def merge_saved_cache(source: Path, destination: Path) -> dict[str, int]:
    source, destination = source.resolve(), destination.resolve()
    if source == destination or not source.is_file():
        raise ValueError("Use an existing source snapshot different from the destination.")
    ReviewRegistry(destination)
    counts = {}
    with sqlite3.connect(source.as_uri() + "?mode=ro", uri=True) as src, sqlite3.connect(destination, timeout=30) as dst:
        src.row_factory = sqlite3.Row
        tables = {row[0] for row in src.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        if src.execute("PRAGMA user_version").fetchone()[0] != 1 or "results" not in tables:
            raise ValueError("Unsupported source cache schema.")
        dst.execute("BEGIN IMMEDIATE")
        for table in ("results", "observed_items", "review_aliases", "item_reviews", "item_display", "review_history"):
            if table not in tables:
                continue
            columns = [r[1] for r in dst.execute(f"PRAGMA table_info({table})")]
            before = dst.total_changes
            for row in src.execute(f"SELECT {','.join(columns)} FROM {table}"):
                if table in {"item_reviews", "item_display"}:
                    source_input = src.execute("SELECT input_json FROM observed_items WHERE item_id=?", (row["item_id"],)).fetchone()
                    dest_input = dst.execute("SELECT input_json FROM observed_items WHERE item_id=?", (row["item_id"],)).fetchone()
                    if not source_input or not dest_input or source_input[0] != dest_input[0]:
                        continue
                dst.execute(f"INSERT OR IGNORE INTO {table} ({','.join(columns)}) VALUES ({','.join('?' for _ in columns)})", tuple(row))
            counts[table] = dst.total_changes - before
        # Preserve quota usage for shared keys without migrating jobs/leases.
        if "review_calls" in tables:
            dst.execute("CREATE TABLE IF NOT EXISTS review_calls (scope TEXT NOT NULL, at REAL NOT NULL)")
            before = dst.total_changes
            for scope, at in src.execute("SELECT DISTINCT scope,at FROM review_calls"):
                dst.execute("INSERT INTO review_calls SELECT ?,? WHERE NOT EXISTS (SELECT 1 FROM review_calls WHERE scope=? AND at=?)", (scope, at, scope, at))
            counts["review_calls"] = dst.total_changes - before
        if "review_tokens" in tables:
            dst.execute("""CREATE TABLE IF NOT EXISTS review_tokens (
                token_id TEXT PRIMARY KEY, scope TEXT NOT NULL, at REAL NOT NULL, tokens INTEGER NOT NULL)""")
            before = dst.total_changes
            for row in src.execute("SELECT token_id,scope,at,tokens FROM review_tokens"):
                dst.execute("""INSERT INTO review_tokens VALUES(?,?,?,?) ON CONFLICT(token_id) DO UPDATE SET
                    tokens=excluded.tokens WHERE excluded.tokens>tokens""", tuple(row))
            counts["review_tokens"] = dst.total_changes - before
        if "review_cooldown" in tables:
            dst.execute("CREATE TABLE IF NOT EXISTS review_cooldown (scope TEXT PRIMARY KEY, until REAL NOT NULL, code TEXT NOT NULL)")
            for scope, until, code in src.execute("SELECT scope,until,code FROM review_cooldown"):
                dst.execute("""INSERT INTO review_cooldown VALUES (?,?,?) ON CONFLICT(scope) DO UPDATE SET
                    until=max(until,excluded.until), code=CASE WHEN excluded.until>until THEN excluded.code ELSE code END""", (scope, until, code))
        dst.commit()
    return counts


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("--destination", type=Path)
    args = parser.parse_args()
    from .settings import get_settings
    print(json.dumps(merge_saved_cache(args.source, args.destination or get_settings().cache_path)))


if __name__ == "__main__":
    main()
