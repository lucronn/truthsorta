from concurrent.futures import ThreadPoolExecutor
import json
from uuid import uuid4

import httpx
from fastapi.testclient import TestClient

from app.guesses import HarmGuess, record_guess
from app.main import create_app
from app.review_registry import ReviewRegistry, observed_input
from app.settings import get_settings
from test_api import install_relay
from test_rankings import item, save


def endpoint(post_id):
    return f"/editorial/posts/{post_id}/guesses"


def test_guesses_return_counts_across_clients_and_keep_the_first_vote():
    store = ReviewRegistry()
    save(store, item(210))
    save(store, item(211))
    browser = str(uuid4())
    api = TestClient(create_app())

    empty = api.get(endpoint(210))
    assert empty.status_code == 200 and empty.headers["cache-control"] == "no-store"
    assert empty.json() == {"total": 0, "counts": {
        "none": 0, "low": 0, "medium": 0, "high": 0, "critical": 0,
    }}
    first = api.post(endpoint(210), json={"browser_id": browser, "level": "high"}).json()
    repeated = api.post(endpoint(210), json={"browser_id": browser, "level": "low"}).json()
    assert first == repeated and repeated["your_guess"] == "high"
    second = api.post(endpoint(210), json={"browser_id": str(uuid4()), "level": "medium"}).json()
    assert second["total"] == 2

    other = api.post(endpoint(211), json={"browser_id": browser, "level": "none"}).json()
    assert other["total"] == 1 and other["your_guess"] == "none"
    public = TestClient(create_app()).get(endpoint(210)).json()
    assert public == {"counts": second["counts"], "total": 2}
    assert public["counts"]["high"] == public["counts"]["medium"] == 1
    with store._connection() as db:
        voters = [row[0] for row in db.execute("SELECT voter FROM harm_guesses")]
    assert browser not in voters and len(set(voters)) == 3


def test_unknown_unreviewed_and_comment_ids_cannot_create_votes():
    store = ReviewRegistry()
    post = item(310)
    save(store, post)
    save(store, item(311, "someone"), post)
    store.observe([observed_input(item(312))])
    api = TestClient(create_app())
    browser = str(uuid4())
    for post_id in (311, 312, 313):
        assert api.post(endpoint(post_id), json={"browser_id": browser, "level": "high"}).status_code == 404
    assert api.post(endpoint(310), json={"browser_id": browser, "level": "extreme"}).status_code == 422
    assert api.post(endpoint(310), json={"browser_id": "other", "level": "low"}).status_code == 422
    assert api.get(endpoint(310)).json()["total"] == 0


def test_simultaneous_guesses_from_one_browser_create_one_vote():
    store = ReviewRegistry()
    save(store, item(410))
    browser = uuid4()

    def submit(level):
        return record_guess("410", HarmGuess(level=level, browser_id=browser), ReviewRegistry())

    with ThreadPoolExecutor(max_workers=2) as executor:
        results = list(executor.map(submit, ("high", "low")))
    assert results[0] == results[1] and results[0].total == 1


def test_facade_sends_votes_to_the_relay(monkeypatch):
    requests = []
    data = {"browser_id": str(uuid4()), "level": "critical"}

    def handler(request):
        requests.append(request)
        summary = {"total": 1, "counts": {"none": 0, "low": 0, "medium": 0, "high": 0, "critical": 1}}
        if request.method == "POST":
            assert json.loads(request.content) == data
            summary["your_guess"] = "critical"
        return httpx.Response(200, json=summary)

    install_relay(monkeypatch, handler)
    get_settings.cache_clear()
    api = TestClient(create_app())
    assert api.post(endpoint(510), json=data).json()["your_guess"] == "critical"
    assert api.get(endpoint(510)).headers["cache-control"] == "no-store"
    assert [request.method for request in requests] == ["POST", "GET"]
    assert all(request.url.path == endpoint(510) for request in requests)
