import sqlite3

import pytest

from app.cache_transfer import merge_saved_cache
from app.review_registry import ReviewRegistry


def database(path, payload):
    ReviewRegistry(path)
    with sqlite3.connect(path) as db:
        db.execute("INSERT INTO results VALUES ('shared','sourced-review',?,1,100,1)", (payload,))
        db.execute("INSERT INTO observed_items VALUES ('1',?,100)", (payload,))
    return path


def test_transfer_preserves_destination_and_repeats_without_changes(tmp_path):
    source = database(tmp_path / "source.db", "source")
    destination = database(tmp_path / "destination.db", "destination")
    with sqlite3.connect(source) as db:
        db.execute("INSERT INTO results VALUES ('new','sourced-review','new',1,200,1)")
        db.execute("INSERT INTO item_reviews VALUES ('1','input','shared','source')")
        db.execute("INSERT INTO item_display VALUES ('1','input','source')")
        db.execute("INSERT INTO jobs VALUES ('new',1,'old-worker',9999999999,0,NULL)")
        db.execute("CREATE TABLE review_calls(scope TEXT,at REAL)")
        db.execute("INSERT INTO review_calls VALUES ('mercury',200)")
        db.execute("CREATE TABLE review_cooldown(scope TEXT PRIMARY KEY,until REAL,code TEXT)")
        db.execute("INSERT INTO review_cooldown VALUES ('mercury',300,'review_rate_limited')")
    counts = merge_saved_cache(source, destination)
    assert counts["results"] == 1
    assert counts["item_reviews"] == counts["item_display"] == 0
    assert all(count == 0 for count in merge_saved_cache(source, destination).values())
    with sqlite3.connect(destination) as db:
        assert db.execute("SELECT payload,generation,completed_at FROM results WHERE key='shared'").fetchone() == ("destination", 1, 100)
        assert db.execute("SELECT count(*) FROM jobs").fetchone()[0] == 0
        assert db.execute("SELECT count(*) FROM review_calls").fetchone()[0] == 1
        assert db.execute("SELECT until FROM review_cooldown").fetchone()[0] == 300


def test_compatible_identity_and_display_transfer_together(tmp_path):
    source = database(tmp_path / "source.db", "same")
    destination = database(tmp_path / "destination.db", "same")
    with sqlite3.connect(source) as db:
        db.execute("INSERT INTO item_reviews VALUES ('1','input','shared','same')")
        db.execute("INSERT INTO item_display VALUES ('1','input','display')")
    counts = merge_saved_cache(source, destination)
    assert counts["item_reviews"] == counts["item_display"] == 1


def test_rejects_self_transfer_and_unknown_schema(tmp_path):
    source = database(tmp_path / "source.db", "same")
    with pytest.raises(ValueError):
        merge_saved_cache(source, source)
    with sqlite3.connect(source) as db:
        db.execute("PRAGMA user_version=99")
    with pytest.raises(ValueError):
        merge_saved_cache(source, tmp_path / "dest.db")


def test_token_history_transfer_deduplicates_without_refunding_usage(tmp_path):
    source = database(tmp_path / "source.db", "same")
    destination = database(tmp_path / "destination.db", "same")
    for path, amount in [(source, 1200), (destination, 2000)]:
        with sqlite3.connect(path) as db:
            db.execute("CREATE TABLE review_tokens(token_id TEXT PRIMARY KEY,scope TEXT,at REAL,tokens INTEGER)")
            db.execute("INSERT INTO review_tokens VALUES('shared','groq_free',100,?)", (amount,))
    with sqlite3.connect(source) as db:
        db.execute("INSERT INTO review_tokens VALUES('new','groq_free',200,500)")
    assert merge_saved_cache(source, destination)["review_tokens"] == 1
    assert merge_saved_cache(source, destination)["review_tokens"] == 0
    with sqlite3.connect(destination) as db:
        assert db.execute("SELECT sum(tokens) FROM review_tokens").fetchone()[0] == 2500
