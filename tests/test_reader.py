import json
import os
import subprocess
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor

import httpx
import pytest
from fastapi.testclient import TestClient

from app import agent, main, openai_review_fallback, review
from conftest import seed_historical_result
from app.errors import ServiceError
from app.review_models import FactReview, ReviewRequest
from app.review_registry import ReviewRegistry, input_key
from app.settings import get_settings
from app.truth_client import TruthClient
from test_agent import item, provider
from test_api import FakeTruth, install_relay

SOURCE = "https://www.nasa.gov/example-evidence/"


def detailed_harm(text="claim", images=False, score=12, **overrides):
    return {"score": score, "level": "low" if score else "none", "categories": ["harassment"] if score else [],
            "rationale": "Fixture contextual assessment.", "limitations": [], "images_assessed": images,
            "findings": [{"category": "harassment", "status": "identified", "evidence_from": "text" if text else "image",
                          "excerpt": text[:400] if text else "Fixture image content", "target": "Fixture target",
                          "explanation": "Fixture targeted language.", "confidence": "medium", "source_urls": [],
                          "claim_indices": [], "intent_evidence": None, "campaign_scope": None}] if score else [], **overrides}


def fact_content(**overrides):
    return {"summary": "A checkable statement.", "verdict": "supported", "explanation": "The cited source supports the claim.",
            "claims": [{"claim": "A checkable statement.", "verdict": "supported", "explanation": "Evidence supports it.", "source_urls": [SOURCE]}],
            "sources": [{"url": SOURCE, "title": "NASA source"}], "content_harm": detailed_harm(score=0), **overrides}


def direct_scopes(claims):
    return [{"claim_index": i, "metric": "Date of the recorded event", "group": "The named subject",
             "timeframe": "The year in the assertion", "premise": "The passage dates a particular event.",
             "baseline_query": None, "counter_query": None} for i in range(len(claims))]


def response_body(data=None, sources=None):
    data = data or fact_content()
    if "queries" in data or ("sources" in data and "content_harm" in data):
        data = {"scope_tests": direct_scopes(data["claims"]), **data}
    return {"status": "completed", "output": [
        {"type": "web_search_call", "status": "completed", "action": {"type": "search", "sources": sources if sources is not None else [{"url": SOURCE}]}},
        {"type": "message", "content": [{"type": "output_text", "text": json.dumps(data), "annotations": []}]},
    ]}


def hosted_provider(monkeypatch, result=None, revise=None):
    """Exercise the public Responses transport and actual passage-ID resolution offline."""
    from app import free_review
    from app.evidence import EvidenceBundle, EvidenceDocument
    calls = []

    def handle(request):
        calls.append(request)
        payload = json.loads(request.content)
        content = payload["input"][0]["content"]
        item = json.loads(content[0]["text"])
        text = item.get("item", item)["text"]
        images = any(part["type"] == "input_image" for part in content)
        data = result if result is not None else fact_content(content_harm=detailed_harm(text, images))
        form = payload["text"]["format"]["name"]
        if form in {"ReviewPlan", "VisualReviewPlan"}:
            claims = [claim["claim"] for claim in data["claims"]]
            wire = {"claims": claims, "scope_tests": direct_scopes(claims),
                    "queries": ["Historical agency record"] if claims else [],
                    "no_verifiable_claim": not claims, "needs_context": False, "coverage_note": ""}
            if form == "VisualReviewPlan":
                wire["screenshot_transcripts"] = [{"image_index": 0, "speaker": "@fixture_author",
                                                   "text": "Apollo 11 landed in July 1969.", "uncertain": False}]
        else:
            assert form == "GroundedReview"
            bases = {"disputed": "direct_contradiction", "supported": "direct_support", "mixed": "conflicting_evidence",
                     "unverifiable": "no_evidence", "opinion": "nonfactual", "satire": "nonfactual"}
            wire = {"summary": data["summary"], "verdict": data["verdict"], "explanation": data["explanation"],
                    "claims": [{"claim_index": i, "verdict": claim["verdict"], "explanation": claim["explanation"],
                                "evidence_basis": bases[claim["verdict"]],
                                "evidence_ids": ["S1P1"] if claim["source_urls"] else []}
                               for i, claim in enumerate(data["claims"])],
                    "content_harm": {k: v for k, v in data["content_harm"].items() if k not in {"level", "categories"}},
                    "rhetorical_postures": data.get("rhetorical_postures") or []}
        envelope = {"status": "completed", "output": [{"type": "message", "content":
                    [{"type": "output_text", "text": json.dumps(wire), "annotations": []}]}]}
        if revise:
            revise(form, envelope)
        return httpx.Response(200, json=envelope)

    monkeypatch.setattr(openai_review_fallback, "_http_client", lambda **kw: httpx.Client(transport=httpx.MockTransport(handle), **kw))
    monkeypatch.setattr(free_review, "retrieve", lambda queries: EvidenceBundle(documents=[EvidenceDocument(
        url=SOURCE, title="Agency record", text="The agency records the date of the event in this fixture.", retrieved_at="2026-11-26")]))
    return calls


@pytest.fixture
def source_provider(monkeypatch):
    return hosted_provider(monkeypatch)


def test_feed_filters_authors_reposts_and_preserves_cursor(monkeypatch):
    upstream = FakeTruth()
    rows = [
        {"id": "5", "content": "Original", "account": {"id": "107780257626128497", "acct": "realDonaldTrump", "avatar": "https://example.com/a.png"}},
        {"id": "4", "content": "Other author", "account": {"acct": "Other"}},
        {"id": "3", "content": "Repost", "account": {"acct": "realDonaldTrump"}, "reblog": {"id": "2"}},
    ]
    upstream.account_statuses = lambda *a, **kw: rows
    monkeypatch.setattr(main, "_client", lambda: upstream)
    response = TestClient(main.create_app()).get("/feed?limit=3")
    assert response.status_code == 200
    data = response.json()
    assert [p["id"] for p in data["posts"]] == ["5"]
    assert data["next_cursor"] == "3" and data["account"] == "realDonaldTrump"
    assert data["posts"][0]["account"]["avatar"] == "https://example.com/a.png"


@pytest.mark.parametrize("legacy_status, claims, expected", [
    ("no_verifiable_claim", [], "no_verifiable_claim"),
    (None, [], "unverifiable"),
    (None, [{"claim": "The polls are closed.", "verdict": "satire", "explanation": "A joke.", "source_urls": []}], "unverifiable"),
])
def test_saved_presidential_verdict_keeps_harm_and_original_record(monkeypatch, legacy_status, claims, expected):
    body = ReviewRequest(item_id="123", text="The polls are closed.",
                         context="Author: @realDonaldTrump. Posted: 2026-11-26T00:00:00Z. ")
    value = FactReview(**fact_content(verdict="satire", claims=claims, sources=[], content_harm=detailed_harm(body.text)),
                       model="fixture", checked_at="2026-11-26T00:00:00Z", verification_method="no_external_evidence",
                       sources_checked=False, images_included=0, latency_ms=0, fact_check_status=legacy_status)
    store = ReviewRegistry()
    store.observe([body])
    key = input_key(body)
    claim = store.claim_many([key])[key]
    assert seed_historical_result(store, claim, value, "sourced-review")
    store.remember(body, key)
    monkeypatch.setattr(review, "_provider_review", lambda _: pytest.fail("Saved review made a provider request"))

    saved = review.saved_review(body.item_id)
    assert saved.fact_check.verdict == review.review_item(body).fact_check.verdict == expected
    assert saved.content_harm.score == value.content_harm.score
    assert saved.harm.score == (26 if claims else 18)
    assert saved.harm_composition.factuality_adjustment == (5 if claims else 0)
    assert saved.fact_check.content_harm.findings == value.content_harm.findings
    if claims:
        assert saved.fact_check.claims[0].verdict == "unverifiable"
    assert store.lookup(body)[1].value.verdict == "satire"
    comment = review.compose_saved_review(body.model_copy(update={"item_type": "comment"}), value, persist_grade=False)
    assert comment.fact_check.verdict == "satire"


def test_direct_provider_receives_presidential_rule_and_factual_schema(source_provider):
    body = ReviewRequest(item_id="123", text="The polls are closed.",
                         context="Author: @realDonaldTrump. Posted: 2026-11-26T00:00:00Z. ")
    ReviewRegistry().observe([body])
    assert review.fact_review(body).verdict == "supported"
    plan, payload = [json.loads(request.content) for request in source_provider]
    assert "tools" not in plan and "scope_tests" in plan["text"]["format"]["schema"]["required"]
    assert "PRESIDENTIAL POSTS" in payload["instructions"]
    assert json.loads(payload["input"][0]["content"][0]["text"])["item"]["presidential_post"] is True
    schema = payload["text"]["format"]["schema"]
    assert "satire" not in schema["properties"]["verdict"]["enum"]
    assert "opinion" not in schema["$defs"]["GroundedClaim"]["properties"]["verdict"]["enum"]


def test_hundred_comment_limit_before_scoring(monkeypatch, provider):
    calls = []
    def get(self, path, **kwargs):
        if path == "/api/v1/statuses/1":
            return {"id": "1", "content": "post", "replies_count": 500}, {}
        calls.append(kwargs["params"].copy())
        offset = (len(calls)-1)*40
        return [{"id": str(i+2), "content": f"Comment {i:03d}", "created_at": f"2026-01-01T00:{i:03d}"} for i in range(offset, offset+40)], {"link": f'<https://example.com/?max_id={offset+40}>; rel="next"'}
    monkeypatch.setattr(TruthClient, "_get", get)
    response = TestClient(main.create_app()).get("/posts/1/comments?sort=oldest&thread_sort=oldest&limit=100&max_pages=20")
    assert response.status_code == 200, response.text
    data = response.json()
    assert len(data["comments"]) == data["comments_fetched"] == 100
    assert data["comments_total"] == 500
    assert data["comments_coverage"]["stop_reason"] == "comment_limit"
    assert len(calls) == 3 and calls[-1]["limit"] == 20
    assert all(p["sort"] == "oldest" for p in calls)
    assert sum(len(json.loads(call["user"])["items"]) for call in provider) == 100
    assert data["comments"][-1]["content_text"] == "Comment 099"


def test_review_reuses_text_harm_and_sources(provider, source_provider, monkeypatch):
    api = TestClient(main.create_app())
    assert api.post("/score", json={"text": "same"}).status_code == 200
    first = api.post("/review", json={"text": "same"}).json()
    assert not first["content_harm"]["cached"] and first["fact_check"]["sources_checked"]
    assert first["harm_composition"]["status"] == "complete"
    monkeypatch.delenv("OPENAI_API_KEY")
    get_settings.cache_clear()
    second = api.post("/review", json={"text": "same"}).json()
    assert second["fact_check"]["cached"]
    assert first["fact_check"]["checked_at"] == second["fact_check"]["checked_at"]
    assert len(provider) == 1 and len(source_provider) == 2


def test_responses_request_images_and_controls(source_provider):
    data = review.review_item(ReviewRequest(text="", image_urls=["https://example.com/image.png"]))
    assert data.harm is not None and data.harm_scope == "text_and_images"
    request = source_provider[0]
    body = json.loads(request.content)
    assert request.url.path == "/v1/responses"
    assert body["model"] == "gpt-6.1-terra" and not body["store"]
    assert body["reasoning"] == {"effort": "none"}
    assert "tools" not in body and body["text"]["format"]["name"] == "VisualReviewPlan"
    assert body["text"]["format"]["strict"] is True
    assert "scope_tests" in body["text"]["format"]["schema"]["required"]
    assert body["input"][0]["content"][1]["type"] == "input_image"
    assert data.fact_check.images_included == 1
    assert data.fact_check.screenshot_transcripts[0].speaker == "@fixture_author"
    assert "screenshot_transcripts" in body["text"]["format"]["schema"]["required"]


@pytest.mark.parametrize("case", ["invented", "missing_claim_source", "missing_overall_source", "unsafe_url", "image_not_assessed", "incomplete", "refusal"])
def test_invalid_evidence_is_not_cached(monkeypatch, case, tmp_path):
    data = fact_content()
    request = ReviewRequest(text="claim")
    if case == "missing_claim_source":
        data["claims"][0]["source_urls"] = []
    elif case == "image_not_assessed":
        request = ReviewRequest(text="claim", image_urls=["https://example.com/p.png"])

    def revise(form, envelope):
        if form != "GroundedReview":
            return
        part = envelope["output"][0]["content"][0]
        wire = json.loads(part["text"])
        if case == "invented":
            wire["claims"][0]["evidence_ids"] = ["S99P1"]
        elif case == "missing_overall_source":
            wire["claims"] = []
        elif case == "unsafe_url":
            harm = detailed_harm("claim")
            harm["findings"][0]["source_urls"] = ["javascript:alert(1)"]
            wire["content_harm"] = {k: v for k, v in harm.items() if k not in {"level", "categories"}}
        elif case == "incomplete":
            envelope["status"] = "incomplete"
        elif case == "refusal":
            envelope["output"][0]["content"] = [{"type": "refusal", "refusal": "private"}]
        part["text"] = json.dumps(wire)

    hosted_provider(monkeypatch, data, revise)
    with pytest.raises(ServiceError):
        review.fact_review(request)
    from app.cache import ResultCache
    from app.review_models import FactReview
    store = ResultCache(get_settings().cache_path)
    assert store.read_many([review.review_key(request)], FactReview, "sourced-review") == {}


def test_opinion_without_search_is_not_externally_verified(monkeypatch):
    from app import free_review
    hosted_provider(monkeypatch, fact_content(verdict="opinion", claims=[], sources=[]))
    monkeypatch.setattr(free_review, "retrieve", lambda *a: pytest.fail("An opinion triggered source research"))
    result = review.fact_review(ReviewRequest(text="I love this"))
    assert result.verdict == "opinion" and not result.sources_checked
    assert result.verification_method == "no_external_evidence"


def test_failure_preserves_harm_and_does_not_fake_image_score(monkeypatch, provider):
    calls = []
    def fail(**kw):
        calls.append(1)
        return httpx.Client(transport=httpx.MockTransport(lambda r: httpx.Response(503, text="private")), **kw)
    monkeypatch.setattr(openai_review_fallback, "_http_client", fail)
    for _ in range(2):
        result = review.review_item(ReviewRequest(text="text"))
        assert result.harm.engine == "heuristic" and result.error_code == "agent_failed" and result.fact_check is None
        assert result.disposition == "unavailable"
    assert len(calls) == 1
    image = review.review_item(ReviewRequest(text="", image_urls=["https://example.com/p.png"]))
    assert image.harm is None and image.fact_check is None


def test_review_survives_fresh_process(provider, source_provider):
    review.review_item(ReviewRequest(text="restart"))
    script = '''
import socket
socket.socket.connect=lambda *a,**kw: (_ for _ in ()).throw(AssertionError("network"))
from app.review import review_item
from app.review_models import ReviewRequest
r=review_item(ReviewRequest(text="restart"))
assert r.harm.cached and r.fact_check.cached
'''
    environment = {**os.environ, "PYTHON_DOTENV_DISABLED": "1"}
    environment.pop("OPENAI_API_KEY", None)
    process = subprocess.run([sys.executable, "-c", script], env=environment, capture_output=True, text=True, timeout=10)
    assert process.returncode == 0, process.stderr


def test_concurrent_review_and_context_identity(monkeypatch, source_provider):
    original = review._provider_review
    count = []
    def slow(body):
        count.append(1)
        time.sleep(0.08)
        return original(body)
    monkeypatch.setattr(review, "_provider_review", slow)
    with ThreadPoolExecutor(max_workers=3) as pool:
        results = list(pool.map(lambda _: review.fact_review(ReviewRequest(text="concurrent")), range(3)))
    assert len(count) == 1 and sum(r.cached for r in results) == 2
    review.fact_review(ReviewRequest(text="concurrent", context="different context"))
    assert len(count) == 2


def test_new_routes_relay_and_validate(monkeypatch):
    calls = []
    def handler(request):
        calls.append(request)
        return httpx.Response(200, json={"safe": True})
    install_relay(monkeypatch, handler)
    api = TestClient(main.create_app())
    assert api.get("/feed").status_code == 200
    assert api.post("/review", json={"text": "x"}).status_code == 200
    assert api.post("/review", json={"text": "x", "image_urls": ["http://localhost/p.png"]}).status_code == 422
    assert len(calls) == 2


def test_feed_caps_overdelivered_upstream_page(monkeypatch):
    upstream = FakeTruth()
    upstream.account_statuses = lambda *a, **kw: [{"id": str(i), "content": "fixture", "account": {"acct": "realDonaldTrump"}} for i in range(20, 0, -1)]
    monkeypatch.setattr(main, "_client", lambda: upstream)
    data = TestClient(main.create_app()).get('/feed?limit=2').json()
    assert [post['id'] for post in data['posts']] == ['20', '19']
    assert data['next_cursor'] == '19'


def test_feed_serves_previous_posts_when_truth_is_unavailable(monkeypatch):
    from app.truth_client import TruthClientError
    upstream = FakeTruth()
    rows = [{"id": str(i), "content": "Cached post", "account": {"acct": "realDonaldTrump"}} for i in (101, 100, 99)]
    upstream.account_statuses = lambda *args, **kwargs: rows
    monkeypatch.setattr(main, "_client", lambda: upstream)
    api = TestClient(main.create_app())
    assert api.get("/feed?limit=3").json()["stale"] is False

    def unavailable(*args, **kwargs):
        raise TruthClientError("truth_failed")

    upstream.account_statuses = unavailable
    page = api.get("/feed?limit=2").json()
    assert page["stale"] is True and page["next_cursor"] == "100"
    assert [post["id"] for post in page["posts"]] == ["101", "100"]
    older = api.get("/feed?limit=2&max_id=100").json()
    assert older["stale"] is True and older["next_cursor"] is None
    assert [post["id"] for post in older["posts"]] == ["99"]
    assert api.get("/feed?max_id=99").status_code == 502
