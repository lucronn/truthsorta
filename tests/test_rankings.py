import json

import httpx
from fastapi.testclient import TestClient

from app import main
from app.models import PostItem
from app.rankings import saved_rankings
from app.review_models import FactReview
from app.review_registry import ReviewRegistry, observed_input
from test_api import install_relay
from test_reader import detailed_harm, fact_content, SOURCE


def item(id, author="realDonaldTrump", text=None, account_id=None):
    return PostItem(id=str(id), content_html="<p>ignored</p>", content_text=text or f"Claim {id} is wrong.",
                    created_at="2026-11-26T10:00:00Z", account={"acct": author, "id": account_id,
                    "display_name": author, "avatar": "https://example.com/avatar.png"}, raw={"private": "omit"})


def save(store, post, parent=None, score=12, verdict="disputed", metadata=True):
    body = observed_input(post, parent)
    store.observe([body], [post] if metadata else None)
    harm = detailed_harm(post.content_text, score=score,
                         level=next(n for t, n in [(70,"critical"),(45,"high"),(25,"medium"),(10,"low"),(0,"none")] if score >= t))
    sources = [SOURCE] if verdict in {"disputed", "mixed", "supported"} else []
    fact = FactReview(**fact_content(verdict=verdict, content_harm=harm,
        claims=[{"claim": post.content_text, "verdict": verdict, "explanation": "Fixture assessment.", "source_urls": sources}]),
        model="fixture", checked_at="2026-11-26T10:00:00Z", verification_method="web_sources",
        sources_checked=bool(sources), images_included=0, latency_ms=1)
    key = "fixture:" + post.id
    assert store.complete(store.claim_many([key])[key], fact, "sourced-review")
    store.remember(body, key)
    return body


def test_separate_rankings_exclude_unknown_changed_routine_and_unverified():
    store = ReviewRegistry()
    p = item(100)
    save(store, p, score=0, verdict="mixed")
    save(store, item(101), score=80, verdict="unverifiable")
    save(store, item(102), score=0, verdict="disputed")
    save(store, item(103, "someone_else"), score=90)
    changed = save(store, item(104), score=95)
    store.observe([changed.model_copy(update={"text": "Edited content"})])
    store.observe([observed_input(item(105))])
    save(store, item(201, "alice", account_id="a"), p, score=45)
    save(store, item(202, "alice", account_id="a"), p, score=75)
    save(store, item(203, "bob"), p, score=60, metadata=False)
    save(store, item(204, "routine", text="Thank you sir"), p, score=80)
    save(store, item(205, "benign"), p, score=0, verdict="supported")
    save(store, item(206, "outside"), item(999), score=99)
    save(store, item(207, "realDonaldTrump"), p, score=99)
    with store._connection() as db:
        before = db.execute("SELECT * FROM results ORDER BY key").fetchall()
    result = saved_rankings(store)
    assert [e.item.id for e in result.untruthful_posts] == ["102", "100"]
    assert result.harmful_posts[0].item.id == "101"
    assert [e.item.id for e in result.commenters] == ["202", "203"]
    assert result.commenters[0].harmful_comments == 2
    assert result.commenters[0].item.account.avatar and not result.commenters[1].avatar_available
    assert result.commenters[1].item.account.acct == "bob"
    assert result.coverage.posts_observed == 5 and result.coverage.posts_reviewed == 3
    assert result.coverage.excluded_reviews == 2
    assert result.coverage.harmful_commenters == 2
    assert [e.rank for e in result.commenters] == [1, 2]
    assert result.commenters[0].item.raw is None and not result.commenters[0].item.content_html
    with store._connection() as db:
        assert db.execute("SELECT * FROM results ORDER BY key").fetchall() == before
    assert saved_rankings(ReviewRegistry()).commenters == result.commenters


def test_top20_stable_ties_and_legacy_identity_dedup():
    store = ReviewRegistry()
    parent = item(1)
    save(store, parent)
    for id in range(30, 60):
        save(store, item(id))
    save(store, item(200, "ALICE"), parent, score=45, metadata=False)
    save(store, item(201, "alice", account_id="same"), parent, score=60)
    result = saved_rankings(store)
    assert len(result.harmful_posts) == len(result.untruthful_posts) == 20
    assert [e.item.id for e in result.harmful_posts] == [str(i) for i in range(59, 39, -1)]
    assert len(result.commenters) == 1 and result.commenters[0].harmful_comments == 2


def test_metadata_backfill_is_matching_and_does_not_change_reviews():
    store = ReviewRegistry()
    p = item(1)
    save(store, p, metadata=False)
    assert not saved_rankings(store).harmful_posts[0].avatar_available
    assert store.backfill_display([p.model_copy(update={"content_text": "different"}), item(2)]) == 0
    assert store.backfill_display([p.model_copy(update={"account": item(1, "spoof").account})]) == 0
    assert store.backfill_display([p.model_copy(update={"created_at": "2020-01-01T00:00:00Z"})]) == 0
    assert store.backfill_display([p]) == 1
    older = p.model_copy(update={"account": p.account.model_copy(update={"avatar": None})})
    assert store.backfill_display([older]) == 1
    ranked = saved_rankings(store).harmful_posts[0]
    assert ranked.item.account.avatar == p.account.avatar
    assert ranked.item.raw is None


def test_alias_only_and_invalid_result_accounted_for():
    store = ReviewRegistry()
    save(store, item(1))
    save(store, item(2))
    with store._connection(write=True) as db:
        db.execute("DELETE FROM item_reviews WHERE item_id='1'")
        db.execute("UPDATE results SET payload='{}' WHERE key='fixture:2'")
    result = saved_rankings(store)
    assert [e.item.id for e in result.harmful_posts] == ["1"]
    assert result.coverage.excluded_reviews == 1


def test_rankings_endpoint_and_relay(monkeypatch):
    api = TestClient(main.create_app())
    empty = api.get("/rankings")
    assert empty.status_code == 200 and empty.json()["commenters"] == []
    calls = []
    def handler(request):
        calls.append(request)
        return httpx.Response(200, json=empty.json())
    install_relay(monkeypatch, handler)
    from app.settings import get_settings
    get_settings.cache_clear()
    assert TestClient(main.create_app()).get("/rankings").json()["harmful_posts"] == []
    assert len(calls) == 1 and calls[0].url.path == "/rankings"
