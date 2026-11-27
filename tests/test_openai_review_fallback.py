import json

import httpx
import pytest

from app import free_review, openai_review_fallback as fallback
from app.cache import ResultCache
from app.evidence import EvidenceBundle, EvidenceDocument
from app.errors import ServiceError
from app.review import fact_review
from app.review_models import FactReview, ReviewRequest
from app.review_queue import ReviewQueue
from app.review_registry import ReviewRegistry, input_key
from app.review_quota import ReviewQuota
from app.settings import get_openai_review_fallback, get_review_settings
from test_reader import detailed_harm, fact_content, response_body

URL = "https://www.nps.gov/whho/"
QUOTE = "White House construction began in 1792 and was completed in 1800."


@pytest.fixture
def openai_requests(monkeypatch):
    monkeypatch.setenv("REVIEW_OPENAI_FALLBACK", "1")
    monkeypatch.setenv("REVIEW_PROVIDER", "gemini_free")
    monkeypatch.setenv("REVIEW_GEMINI_API_KEY", "offline-gemini")
    calls, options = [], {}

    def handle(request):
        assert request.url == "https://api.openai.com/v1/responses"
        assert request.headers["authorization"] == "Bearer offline-test-key"
        payload = json.loads(request.content)
        calls.append(payload)
        assert payload["model"] == "gpt-6.1-terra" and not payload["store"]
        if options.get("rate_limit"):
            return httpx.Response(429, headers={"Retry-After": "120"})
        name = payload["text"]["format"]["name"]
        if name == "ReviewPlan":
            data = {"claims": ["White House construction started in 1792."],
                    "queries": ["White House dates NPS"], "no_verifiable_claim": False,
                    "needs_context": False, "coverage_note": ""}
        elif name == "GroundedReview":
            data = {"summary": "Construction dates.", "verdict": "supported", "explanation": "The source records the start.",
                    "claims": [{"claim_index": 0, "verdict": "supported", "evidence_basis": "direct_support",
                                "explanation": "The NPS gives 1792.", "evidence_ids": ["S1P1"]}],
                    "content_harm": {k: v for k, v in detailed_harm(score=0).items() if k not in {"level", "categories"}}}
        else:
            assert name == "ClaimAnswers"
            assert payload["tools"][0]["type"] == "web_search" and payload["max_tool_calls"] == 4
            data = {"claims": [{"claim_index": 1, "verdict": "disputed", "explanation": "Completion was in 1800.",
                                "quote": QUOTE if not options.get("wrong_quote") else "Fabricated passage not on the page.",
                                "source_url": URL}]}
        return httpx.Response(200, json=response_body(data, [{"url": URL}] if not options.get("wrong_url") else []))

    monkeypatch.setattr(fallback, "_http_client", lambda **kw: httpx.Client(transport=httpx.MockTransport(handle), **kw))
    doc = EvidenceDocument(url=URL, title="National Park Service", text=QUOTE, retrieved_at="2026-11-27T00:00:00Z")
    monkeypatch.setattr(fallback, "fetch_document", lambda *a: doc)
    monkeypatch.setattr(free_review, "retrieve", lambda *a: EvidenceBundle(documents=[doc]))
    return calls, options


def observe(store):
    body = ReviewRequest(item_id="123", text="White House construction started in 1792.")
    store.observe([body])
    return body


@pytest.mark.parametrize("path", ["direct", "queue"])
def test_missing_review_reaches_openai_and_stays_cached(openai_requests, path):
    calls, _ = openai_requests
    ReviewQuota(get_review_settings()).block(60)
    store = ReviewQueue()
    body = observe(store)
    if path == "direct":
        first = fact_review(body)
    else:
        store.snapshot([body.item_id], submit=True)
        assert store.run_once()
        first = store.snapshot([body.item_id]).items[body.item_id].result.fact_check
    assert first.provider == "openai_fallback" and first.review_fallback.mode == "full_review"
    assert first.evidence_quotes[0].quote == QUOTE
    assert fact_review(body).cached and len(calls) == 2
    assert all("tools" not in request for request in calls)
    with store._connection() as db:
        assert db.execute("SELECT count(*) FROM review_calls WHERE scope='openai_fallback'").fetchone()[0] == 2


@pytest.mark.parametrize("mode", [None, "wrong_quote", "wrong_url", "rate_limit"])
def test_research_changes_only_unresolved_claims_and_reuses_attempt(openai_requests, mode):
    calls, options = openai_requests
    if mode:
        options[mode] = True
    store = ReviewRegistry()
    body = observe(store)
    data = fact_content()
    data["claims"].append({"claim": "The White House was completed in 1792.", "verdict": "unverifiable",
                           "explanation": "The prior search left this unresolved.", "source_urls": []})
    prior = FactReview(**data, provider="mercury", model="mercury-3", checked_at="2026-11-27T00:00:00Z",
                      verification_method="web_sources", sources_checked=True, images_included=0, latency_ms=12)
    key = input_key(body)
    claim = store.claim_many([key])[key]
    assert store.complete(claim, prior, "sourced-review")
    store.remember(body, key)
    result = fallback.supplement_review(body, prior)
    assert result.content_harm == prior.content_harm and result.claims[0] == prior.claims[0]
    assert result.claims[1].verdict == ("unverifiable" if mode else "disputed")
    if mode != "rate_limit":
        assert result.review_fallback.resolved_claim_indices == ([] if mode else [1])
        assert store.publish_supplement(body, key, 1, result)
        assert not store.publish_supplement(body, key, 1, result)
        assert store.lookup(body)[1].value == result
        assert ResultCache(store.path).read_many([key], FactReview, "sourced-review")[key].value == prior
    else:
        assert result is prior
    assert fallback.supplement_review(body, prior) == result and len(calls) == 1


def test_anonymous_requests_cannot_spend_fallback_budget(openai_requests):
    calls, _ = openai_requests
    error = ServiceError("agent_failed")
    with pytest.raises(ServiceError) as exc:
        fallback.recover_missing(ReviewRequest(text="An anonymous review."), error)
    assert exc.value is error and not calls


def test_model_changes_share_paid_request_limit(openai_requests, monkeypatch):
    monkeypatch.setenv("REVIEW_OPENAI_DAILY_LIMIT", "1")
    ReviewQuota(get_openai_review_fallback()).reserve()
    monkeypatch.setenv("REVIEW_OPENAI_MODEL", "gpt-6.2-sol")
    with pytest.raises(ServiceError) as exc:
        ReviewQuota(get_openai_review_fallback()).reserve()
    assert exc.value.code == "review_quota_exhausted"


def test_saved_gap_can_finish_after_quota_recovers(openai_requests):
    calls, _ = openai_requests
    store = ReviewRegistry()
    body = observe(store)
    data = fact_content()
    data["claims"].append({"claim": "The White House was completed in 1792.", "verdict": "unverifiable",
                           "explanation": "No evidence yet.", "source_urls": []})
    original = FactReview(**data, provider="mercury", model="mercury-3", checked_at="2026-11-27T00:00:00Z",
                          verification_method="web_sources", sources_checked=True, images_included=0, latency_ms=12)
    key = input_key(body)
    assert store.complete(store.claim_many([key])[key], original, "sourced-review")
    store.remember(body, key)
    ReviewQuota(get_openai_review_fallback()).block(30)
    assert not fallback.process_saved_gap(store)
    assert not calls and store.lookup(body)[1].value == original
    with store._connection(write=True) as db:
        db.execute("UPDATE review_cooldown SET until=0 WHERE scope='openai_fallback'")
    assert fallback.process_saved_gap(store)
    assert store.lookup(body)[1].value.claims[1].verdict == "disputed"
    assert not fallback.process_saved_gap(store) and len(calls) == 1
