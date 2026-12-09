from concurrent.futures import ThreadPoolExecutor
import json
from uuid import uuid4

import httpx
import pytest
from fastapi.testclient import TestClient

from app import community_ratings
from app.community_ratings import CommunityVote, record_rating
from app.main import create_app
from app.review_registry import ReviewRegistry, observed_input
from app.settings import get_settings
from test_api import install_relay
from test_rankings import item, save


lookup = "/community/ratings/lookup"


def vote(api, item_id, browser, level):
    return api.post(f"/community/ratings/{item_id}", json={"browser_id": browser, "level": level})


def test_empty_aggregate_replacement_and_item_scoped_privacy(monkeypatch):
    store = ReviewRegistry()
    post = item(201)
    reply = item(202, "somebody")
    save(store, post)
    save(store, reply, post)
    api = TestClient(create_app())
    browser, other = str(uuid4()), str(uuid4())
    data = {"item_ids": ["201", "202"], "browser_id": browser}
    zeros = {"none": 0, "low": 0, "moderate": 0, "high": 0}
    assert api.post("/editorial/posts/201/guesses", json={"browser_id": browser, "level": "critical"}).status_code == 200
    start = api.post(lookup, json=data)
    assert start.headers["cache-control"] == "no-store"
    assert start.json()["items"]["201"] == {"counts": zeros, "total": 0, "your_rating": None}
    assert vote(api, "201", browser, "high").headers["cache-control"] == "no-store"
    assert vote(api, "201", other, "high").json()["total"] == 2
    changed = vote(api, "201", browser, "moderate").json()
    assert changed == {"counts": {**zeros, "moderate": 1, "high": 1}, "total": 2, "your_rating": "moderate"}
    assert vote(api, "201", browser, "moderate").json() == changed
    assert vote(api, "202", browser, "none").json()["your_rating"] == "none"
    assert api.get("/editorial/posts/201/guesses").json()["counts"]["critical"] == 1

    # Looking up cards never reads their saved evidence or opens the review registry.
    monkeypatch.setattr(community_ratings, "ReviewRegistry", lambda: pytest.fail("Count lookup opened the review registry"))
    reports = TestClient(create_app()).post(lookup, json=data).json()["items"]
    assert reports == {"201": changed, "202": {"counts": {**zeros, "none": 1}, "total": 1, "your_rating": "none"}}
    public = api.post(lookup, json={"item_ids": ["201", "201", "202"]}).json()
    assert public["items"]["201"] == {**changed, "your_rating": None}
    assert browser not in str(public)
    with store._connection() as db:
        voters = [row[0] for row in db.execute("SELECT voter FROM community_harm_ratings")]
    assert browser not in voters and len(set(voters)) == 3


def test_only_published_items_and_four_levels_accept_ratings():
    store = ReviewRegistry()
    post = item(204)
    save(store, post)
    store.observe([observed_input(item(205))])
    save(store, item(206, "routine", "Thank you sir"), post)
    changed = save(store, item(207))
    store.observe([changed.model_copy(update={"text": "Changed since review."})])
    orphan = save(store, item(208, "reader"), post)
    store.observe([orphan.model_copy(update={"post_id": None})])
    api = TestClient(create_app())
    browser = str(uuid4())
    for item_id in ("205", "206", "207", "208", "999"):
        assert vote(api, item_id, browser, "low").status_code == 404
    for level in ("critical", "medium", "extreme"):
        assert vote(api, "204", browser, level).status_code == 422
    assert vote(api, "204", "invalid", "none").status_code == 422
    assert api.post(lookup, json={"item_ids": ["a"]}).status_code == 422
    assert api.post(lookup, json={"item_ids": ["204"] * 51}).status_code == 422


def test_concurrent_writes_update_one_ballot():
    store = ReviewRegistry()
    save(store, item(210))
    browser = uuid4()

    def submit(level):
        return record_rating("210", CommunityVote(level=level, browser_id=browser), store)

    with ThreadPoolExecutor(max_workers=2) as executor:
        results = list(executor.map(submit, ("low", "high")))
    assert [r.your_rating for r in results] == ["low", "high"]
    assert all(r.total == 1 and r.counts[r.your_rating] == 1 for r in results)
    with store._connection() as db:
        assert db.execute("SELECT count(*) FROM community_harm_ratings").fetchone()[0] == 1


def test_facade_relays_private_batched_reads_and_writes(monkeypatch):
    browser = str(uuid4())
    requests = []
    summary = {"counts": {"none": 0, "low": 1, "moderate": 0, "high": 0}, "total": 1, "your_rating": "low"}

    def handler(request):
        requests.append((request.url.path, json.loads(request.content)))
        return httpx.Response(200, json={"items": {"301": summary}} if request.url.path == lookup else summary)

    install_relay(monkeypatch, handler)
    get_settings.cache_clear()
    api = TestClient(create_app())
    assert vote(api, "301", browser, "low").json() == summary
    data = {"item_ids": ["301"], "browser_id": browser}
    response = api.post(lookup, json=data)
    assert response.json()["items"]["301"] == summary and response.headers["cache-control"] == "no-store"
    assert requests == [("/community/ratings/301", {"level": "low", "browser_id": browser}), (lookup, data)]
