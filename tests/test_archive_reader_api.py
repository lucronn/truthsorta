from fastapi.testclient import TestClient

from app.api_docs import HealthReport
from app.main import create_app
from app.models import MediaItem
from app.review_models import FactReview
from app.review_registry import ReviewRegistry, observed_input
from conftest import seed_historical_result
from test_rankings import item, save
from test_reader import SOURCE, detailed_harm, fact_content


def test_find_older_reviewed_wording_before_pagination():
    store = ReviewRegistry()
    text = "Trump’s baby-investor playbook"
    posts = [item(41, text=text), item(30, text="Second " + text)]
    for post in posts:
        save(store, post, verdict="supported", score=0)
    for post_id in range(100, 112):
        save(store, item(post_id), verdict="supported", score=0)
    save(store, item(95, "another_account", text=text))
    store.observe([observed_input(item(96, text=text + " is awaiting review."))])

    api = TestClient(create_app())
    assert len(api.get("/editorial/feed?filter=reviewed").json()["items"]) == 10
    params = {"filter": "reviewed", "q": "TRUMP'S baby investor playbook", "limit": 1}
    first = api.get("/editorial/feed", params=params).json()
    assert [r["item"]["id"] for r in first["items"]] == ["41"]
    second = api.get("/editorial/feed", params={**params, "cursor": first["next_cursor"]}).json()
    assert [r["item"]["id"] for r in second["items"]] == ["30"]
    assert second["next_cursor"] is None
    assert api.get("/editorial/feed", params={**params, "media": True}).json()["items"] == []
    assert api.get("/editorial/feed", params={"q": "%_"}).json()["items"] == []
    assert api.get("/editorial/feed?cursor=41&max_id=30").status_code == 422


def test_searches_saved_transcripts_and_legacy_media_metadata():
    store = ReviewRegistry()
    image = item(91).model_copy(update={
        "content_text": "", "media_attachments": [MediaItem(type="image", url="https://example.org/91.jpg")]
    })
    body = observed_input(image)
    store.observe([body])
    find = "The county board added 83 ballots."
    claims = [{"claim": find, "verdict": "supported", "explanation": "The ledger lists 83.", "source_urls": [SOURCE]}]
    fact = FactReview(**fact_content(content_harm=detailed_harm(images=True, score=0), claims=claims),
                      screenshot_transcripts=[{"image_index": 0, "text": find, "speaker": None, "uncertain": False}],
                      model="fixture", checked_at="2026-12-09", verification_method="web_sources",
                      sources_checked=True, images_included=1, latency_ms=1)
    key = "fixture:screenshot"
    assert seed_historical_result(store, store.claim_many([key])[key], fact, "sourced-review")
    store.remember(body, key)
    api = TestClient(create_app())
    for view in ("claims", "reviewed"):
        result = api.get("/editorial/feed", params={"filter": view, "media": True, "q": "83 ballots"}).json()
        assert [row["item"]["id"] for row in result["items"]] == ["91"]
    assert api.get("/editorial/feed", params={"q": "unrelated"}).json()["items"] == []


def test_scored_archive_pages_through_unsupported_risk_and_genuine_zero():
    store = ReviewRegistry()
    save(store, item(112, text="A reviewed claim with no settled record."), verdict="unverifiable", score=0)
    save(store, item(109, text="The published ledger records 17 entries."), verdict="supported", score=0)
    save(store, item(108, text="A separate allegation about the ledger."), verdict="disputed", score=65)
    api = TestClient(create_app())
    result = api.get("/editorial/feed?scored=true&limit=1").json()
    assert result["items"][0]["item"]["id"] == result["next_cursor"] == "112"
    risk = result["items"][0]["review"]["harm_composition"]["claim_risks"]
    assert risk == [{"claim_index": 0, "editorial_label": "lie", "points": 20}]
    result = api.get("/editorial/feed?scored=true&limit=1&cursor=112").json()
    assert result["items"][0]["item"]["id"] == result["next_cursor"] == "109"
    assert result["items"][0]["review"]["harm"]["score"] == 0
    assert api.get("/editorial/feed?scored=true&cursor=109").json()["items"][0]["item"]["id"] == "108"
    assert api.get("/editorial/feed?q=settled%20record").json()["items"][0]["item"]["id"] == "112"


def test_saved_reply_deep_link_is_bound_to_its_observed_parent_and_review():
    store = ReviewRegistry()
    parent, other = item(400), item(499)
    save(store, other)
    store.observe([observed_input(parent)], [parent])
    reply = item(401, "fixture_reply")
    save(store, reply, parent, score=75)
    save(store, item(402, "fixture_reply", text="Thank you sir"), parent, score=70)
    save(store, item(403, "fixture_reply"), parent, score=0, verdict="supported")
    outside = item(450, "another_account")
    store.observe([observed_input(outside)], [outside])
    save(store, item(451, "fixture_reply"), outside, score=75)
    api = TestClient(create_app())
    base = "/editorial/posts"
    response = api.get(f"{base}/400/comments/401")
    assert response.status_code == 200
    data = response.json()
    assert (data["parent"]["id"], data["item"]["id"]) == ("400", "401")
    assert data["item"]["raw"] is None and data["parent"]["content_html"] == ""
    for path in ("499/comments/401", "400/comments/402", "400/comments/403",
                 "400/comments/400", "450/comments/451", "400/comments/455"):
        assert api.get(f"{base}/{path}").status_code == 404
    store.observe([observed_input(reply.model_copy(update={"content_text": "Edited original wording"}), parent)])
    assert api.get(f"{base}/400/comments/401").status_code == 404


def test_documented_reader_workflow_and_health_share_the_runtime_shape():
    api = TestClient(create_app())
    schema = api.get("/openapi.json").json()
    routes = schema["paths"]
    groups = {tag["name"] for tag in schema["tags"]}
    assert all(op["tags"] and set(op["tags"]) <= groups for methods in routes.values() for op in methods.values())
    assert routes["/editorial/feed"]["get"]["tags"] != routes["/internal/resignin"]["get"]["tags"]
    assert "filter=high_harm&limit=1" in schema["info"]["description"]
    assert api.get("/docs").status_code == api.get("/redoc").status_code == 200
    sample = routes["/health"]["get"]["responses"]["200"]["content"]["application/json"]
    assert sample["schema"]["$ref"].endswith("/HealthReport")
    example = HealthReport.model_validate(sample["example"])
    live = HealthReport.model_validate(api.get("/health").json())
    assert example.ok and live.ok
    assert example.model_dump().keys() == live.model_dump().keys()
