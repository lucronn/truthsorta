"""Commenter profiles read the same public reviews as the Hall, across threads."""
import httpx
from fastapi.testclient import TestClient

from app import rankings
from app.main import create_app
from app.review_registry import ReviewRegistry, observed_input
from test_api import install_relay
from test_rankings import item, save


def test_profile_pages_saved_comments_across_threads_and_renames_without_reprocessing(monkeypatch):
    store = ReviewRegistry()
    first, second = item(1), item(2)
    store.observe([observed_input(first), observed_input(second)], [first, second])
    save(store, item(9, "Old.Name", account_id="123"), first)
    save(store, item(11, "OLD.NAME"), second, metadata=False)
    save(store, item(102, "new_name", account_id="123"), first)
    save(store, item(103, "@New_Name@truthsocial.com"), second, metadata=False)
    with store._connection(write=True) as db:
        # A historical result may be reachable only by its review alias.
        db.execute("DELETE FROM item_reviews WHERE item_id='11'")
    for n in range(20):
        save(store, item(200 + n, f"other{n}", account_id=str(800 + n)), first, score=85)
    assert "123" not in {e.item.account.id for e in rankings.saved_rankings(store).commenters}

    saved = rankings.compose_saved_review
    seen = set()

    def capture(body, fact, **kwargs):
        seen.add(body.item_id)
        assert kwargs["persist_grade"] is False
        return saved(body, fact, **kwargs)

    monkeypatch.setattr(rankings, "compose_saved_review", capture)
    with store._connection() as db:
        before = db.execute("SELECT * FROM results ORDER BY key").fetchall()
    api = TestClient(create_app())
    path = "/editorial/commenters/id%3A123"
    response = api.get(path, params={"limit": 2})
    assert response.status_code == 200
    data = response.json()
    assert data["account"]["acct"] == "new_name" and data["account"]["avatar"]
    assert data["total"] == 4 and data["next_cursor"] == "102"
    assert [(r["item"]["id"], r["parent"]["id"]) for r in data["items"]] == [("103", "2"), ("102", "1")]
    assert all(r["review"]["fact_check"]["cached"] for r in data["items"])
    for row in data["items"]:
        for original in (row["item"], row["parent"]):
            assert original["raw"] is None and original["content_html"] == ""
    second_page = api.get(path, params={"limit": 2, "cursor": data["next_cursor"]}).json()
    assert [r["item"]["id"] for r in second_page["items"]] == ["11", "9"]
    assert second_page["next_cursor"] is None and second_page["total"] == 4
    assert api.get("/editorial/commenters/acct:old.Name?limit=2").json() == data
    assert seen == {"9", "11", "102", "103"}
    with store._connection() as db:
        assert db.execute("SELECT * FROM results ORDER BY key").fetchall() == before


def test_reused_handle_does_not_combine_ids_or_assign_ambiguous_legacy_comments():
    store = ReviewRegistry()
    post = item(1)
    store.observe([observed_input(post)])
    save(store, item(91, "reader", account_id="1"), post)
    save(store, item(92, "Reader", account_id="2"), post)
    save(store, item(93, "READER"), post, metadata=False)
    save(store, item(94, "legacy"), post, metadata=False)
    assert len(rankings.saved_rankings(store).commenters) == 4
    api = TestClient(create_app())
    for key, expected in [("id:1", "91"), ("id:2", "92"), ("acct:reader", "93"), ("acct:LeGaCy", "94")]:
        data = api.get("/editorial/commenters/" + key).json()
        assert data["total"] == 1 and data["items"][0]["item"]["id"] == expected


def test_profile_excludes_stale_unreviewed_private_and_unrelated_replies():
    store = ReviewRegistry()
    post, outside = item(1), item(2, "another_author")
    store.observe([observed_input(post), observed_input(outside)])
    save(store, item(81, "reader", account_id="1"), post)
    save(store, item(82, "reader", account_id="1", text="Thank you sir"), post)
    save(store, item(83, "reader", account_id="1"), post, score=0, verdict="supported")
    save(store, item(84, "reader", account_id="1"), outside)
    save(store, item(85, "reader", account_id="1").model_copy(update={"visibility": "private"}), post)
    changed = save(store, item(86, "reader", account_id="1"), post)
    store.observe([changed.model_copy(update={"text": "The reply changed."})])
    pending = item(87, "reader", account_id="1")
    store.observe([observed_input(pending, post)], [pending])
    save(store, item(88, "realDonaldTrump"), post)
    save(store, item(89, "no_harm"), post, score=0, verdict="supported")
    api = TestClient(create_app())
    data = api.get("/editorial/commenters/id:1").json()
    assert data["total"] == 1 and data["items"][0]["item"]["id"] == "81"
    hall = rankings.saved_rankings(store).commenters
    assert len(hall) == 1 and hall[0].harmful_comments == 1
    assert hall[0].review.harm.score == data["items"][0]["review"]["harm"]["score"]
    for key in ("acct:no_harm", "acct:realDonaldTrump", "id:999"):
        assert api.get("/editorial/commenters/" + key).status_code == 404


def test_profile_validates_identity_and_paging_before_relay(monkeypatch):
    calls = []

    def handler(request):
        calls.append(request)
        return httpx.Response(404, json={"detail": {"code": "not_found"}})

    install_relay(monkeypatch, handler)
    api = TestClient(create_app())
    for path in ("acct:@bad", "acct:", "id:abc", "id:1?limit=21", "id:1?cursor=word", "acct:" + "a" * 65):
        assert api.get("/editorial/commenters/" + path).status_code == 422
    path = "/editorial/commenters/id:123?limit=2&cursor=100"
    assert api.get(path).status_code == 404
    assert len(calls) == 1 and calls[0].url.raw_path == path.encode()
