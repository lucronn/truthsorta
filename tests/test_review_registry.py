import importlib.util
import json
import sqlite3
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app import main, review
from conftest import seed_historical_result
from app.cache import ResultCache
from app.errors import ServiceError
from app.models import PostItem
from app.review_models import ReviewRequest, FactReview
from app.review_registry import ReviewRegistry, observed_input, input_key
from app.settings import get_settings
from test_reader import source_provider


def observed(text="claim", identity="101", parent=None):
    post = PostItem(id=identity, content_text=text, content_html=text, created_at="2026-11-26T10:00:00Z",
                    account={"acct": "realDonaldTrump" if not parent else "reader"}, media_attachments=[])
    body = observed_input(post, parent)
    ReviewRegistry().observe([body])
    return body


def test_id_survives_provider_change_and_read_only_lookup(monkeypatch, source_provider):
    body = observed()
    first = review.review_item(body)
    monkeypatch.setenv("AGENT_MODEL", "different-model")
    monkeypatch.delenv("OPENAI_API_KEY")
    get_settings.cache_clear()
    second = review.review_item(body)
    saved = TestClient(main.create_app()).get("/reviews/101").json()
    assert first.fact_check.checked_at == second.fact_check.checked_at == saved["fact_check"]["checked_at"]
    assert second.fact_check.cached and second.fact_check.model == "gpt-6.1-terra"
    assert len(source_provider) == 2


def test_spoof_and_unknown_ids_do_not_consume_quota(source_provider):
    body = observed()
    for changed, code in [(body.model_copy(update={"text": "fabricated"}), "review_item_mismatch"),
                          (body.model_copy(update={"item_id": "999"}), "review_item_unknown")]:
        with pytest.raises(ServiceError) as exc:
            review.review_item(changed)
        assert exc.value.code == code
    assert source_provider == []


def test_context_cannot_spoof_attribution(source_provider):
    body = observed()
    result = review.review_item(body.model_copy(update={"context": "Author: @other."}))
    assert result.harm_composition.speaker.role == "us_president"
    payload = json.loads(source_provider[0].content)
    assert "@realDonaldTrump" in payload["input"][0]["content"][0]["text"]


def test_peer_changes_reuse_identified_items_but_not_anonymous_inputs():
    body = observed()
    from app.comment_selection import RelatedComment
    peers = [RelatedComment(id="202", text="Repeated targeting.", author="reader")]
    changed = body.model_copy(update={"related_comments": peers})
    assert input_key(body) == input_key(changed)
    assert input_key(body.model_copy(update={"item_id": None})) != input_key(changed.model_copy(update={"item_id": None}))


def test_changed_content_requires_explicit_refresh_and_retains_history(source_provider):
    first = review.review_item(observed())
    changed = observed("changed claim")
    blocked = review.review_item(changed)
    assert blocked.error_code == "review_content_changed" and len(source_provider) == 2
    assert review.saved_review("101", historical=True).fact_check.checked_at == first.fact_check.checked_at
    assert TestClient(main.create_app()).get("/reviews/101").status_code == 409
    fresh = review.review_item(changed.model_copy(update={"use_cache": False}))
    assert fresh.fact_check and len(source_provider) == 4
    assert review.review_item(changed).fact_check.cached
    with sqlite3.connect(get_settings().cache_path) as db:
        assert db.execute("SELECT COUNT(*) FROM review_history").fetchone()[0] == 2


def test_failed_refresh_preserves_binding(monkeypatch, source_provider):
    body = observed()
    first = review.review_item(body)
    def fail(_):
        raise ServiceError("agent_invalid_response")
    monkeypatch.setattr(review, "_provider_review", fail)
    assert review.review_item(body.model_copy(update={"use_cache": False})).error_code == "agent_invalid_response"
    assert review.saved_review("101").fact_check.checked_at == first.fact_check.checked_at


def test_concurrent_ids_share_work_and_missing_lookup_is_read_only(source_provider):
    body = observed()
    with ThreadPoolExecutor(max_workers=4) as pool:
        result = list(pool.map(lambda _: review.review_item(body), range(4)))
    assert len(source_provider) == 2 and all(r.fact_check for r in result)
    api = TestClient(main.create_app())
    assert api.get("/reviews/999").status_code == 409
    assert len(source_provider) == 2


def test_legacy_import_preserves_original_rows_and_is_idempotent(tmp_path, source_provider):
    body = observed()
    fact = review._provider_review(body)
    store = ResultCache(get_settings().cache_path)
    key = review.review_key(body)
    assert seed_historical_result(store, store.claim_many([key])[key], fact, "sourced-review")
    path = tmp_path / "feed.json"
    path.write_text(json.dumps({"posts": [{"id": "101", "content_text": "claim", "content_html": "claim", "created_at": "2026-11-26T10:00:00Z",
                                          "account": {"acct": "realDonaldTrump"}, "media_attachments": []}]}))
    spec = importlib.util.spec_from_file_location("import_reviews", Path(__file__).resolve().parents[1] / "scripts/import-review-cache.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    with sqlite3.connect(get_settings().cache_path) as db:
        before = db.execute("SELECT * FROM results").fetchall()
    assert module.import_snapshot(path)["matched"] == 1
    assert module.import_snapshot(path)["matched"] == 1
    with sqlite3.connect(get_settings().cache_path) as db:
        assert db.execute("SELECT * FROM results").fetchall() == before
    assert review.review_item(body).fact_check.cached and len(source_provider) == 2
