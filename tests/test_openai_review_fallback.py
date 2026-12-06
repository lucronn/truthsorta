import json

import httpx
import pytest

from app import free_review, openai_review_fallback as fallback
from conftest import seed_historical_result
from app.cache import ResultCache
from app.evidence import EvidenceBundle, EvidenceDocument
from app.errors import ServiceError
from app.review import fact_review
from app.review_models import FactReview, ReviewRequest
from app.review_queue import ReviewQueue
from app.review_registry import ReviewRegistry, input_key
from app.review_quota import ReviewQuota
from app.settings import get_openai_review_fallback, get_review_settings
from test_reader import detailed_harm, direct_scopes, fact_content, response_body

URL = "https://www.nps.gov/whho/"
QUOTE = "White House construction began in 1792 and was completed in 1800."


def sourced_prior():
    data = fact_content()
    url = data["sources"][0]["url"]
    data.update(evidence_quotes=[dict(claim_index=0, source_url=url, quote="The archived source supports the original claim.")],
                evidence_audit=[dict(url=url, kind="page", retrieved_at="2026-11-27", content_sha256="b" * 64)])
    return data


@pytest.fixture
def openai_requests(monkeypatch):
    monkeypatch.setenv("REVIEW_OPENAI_FALLBACK", "1")
    monkeypatch.setenv("REVIEW_PROVIDER", "gemini_free")
    monkeypatch.setenv("REVIEW_GEMINI_API_KEY", "offline-gemini")
    monkeypatch.setenv("REVIEW_OPENAI_RPM", "10")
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
        if name in {"ReviewPlan", "VisualReviewPlan"}:
            data = {"claims": ["White House construction started in 1792."],
                    "queries": ["White House dates NPS"], "no_verifiable_claim": False,
                    "needs_context": False, "coverage_note": ""}
            if name == "VisualReviewPlan":
                data["screenshot_transcripts"] = []
        elif name == "SavedScopes":
            assert "tools" not in payload
            claims = json.loads(payload["input"][0]["content"][0]["text"])["claims"]
            data = {"scope_tests": [{**scope, "claim_index": c["claim_index"]}
                                  for scope, c in zip(direct_scopes(claims), claims)]}
        elif name == "GroundedReview":
            data = {"summary": "Construction dates.", "verdict": "supported", "explanation": "The source records the start.",
                    "claims": [{"claim_index": 0, "verdict": "supported", "evidence_basis": "direct_support",
                                "explanation": "The NPS gives 1792.", "evidence_ids": ["S1P1"]}],
                    "content_harm": {k: v for k, v in detailed_harm(score=0).items() if k not in {"level", "categories"}}}
        else:
            assert name == "ClaimAnswers"
            assert payload["tools"][0]["type"] == "web_search" and payload["max_tool_calls"] == 4
            data = {"claims": [{"claim_index": options.get("claim_index", 1), "verdict": "disputed", "explanation": "Completion was in 1800.",
                                "quote": QUOTE if not options.get("wrong_quote") else "Fabricated passage not on the page.",
                                "source_url": URL}]}
            if options.get("inconclusive"):
                data["claims"][0].update(verdict="unverifiable", explanation="The available records did not settle the claim.",
                                         quote=None, source_url=None)
        return httpx.Response(200, json=response_body(data, [{"url": URL}] if not options.get("wrong_url") else []))

    monkeypatch.setattr(fallback, "_http_client", lambda **kw: httpx.Client(transport=httpx.MockTransport(handle), **kw))
    doc = EvidenceDocument(url=URL, title="National Park Service", text=QUOTE, retrieved_at="2026-11-27T00:00:00Z")
    monkeypatch.setattr(fallback, "fetch_document", lambda *a: doc)
    monkeypatch.setattr(free_review, "retrieve", lambda *a: EvidenceBundle(documents=[doc]))
    return calls, options


@pytest.mark.parametrize("model", [free_review.ReviewPlan, free_review.VisualReviewPlan])
def test_openai_single_post_plans_constrain_context_searches(openai_requests, model):
    calls, _ = openai_requests
    images = [{"image_url": "https://example.org/post.jpg"}] if model is free_review.VisualReviewPlan else []
    result = free_review._generate(free_review._PLAN, {"text": "Construction began in 1792."}, images, model,
                                   cfg=get_openai_review_fallback(), cap=25, tokens=4400)
    assert isinstance(result, model)
    branches = calls[0]["text"]["format"]["schema"]["$defs"]["ScopeTest"]["anyOf"]
    assert {next(iter(b["properties"])) for b in branches} == {"claim_index", "metric", "group", "timeframe"}
    for branch in branches:
        fields = branch["properties"]
        expected = "null" if next(iter(fields)) == "claim_index" else "string"
        assert fields["baseline_query"]["type"] == fields["counter_query"]["type"] == expected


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
    data = sourced_prior()
    data["claims"].append({"claim": "The White House was completed in 1792.", "verdict": "unverifiable",
                           "explanation": "The prior search left this unresolved.", "source_urls": []})
    prior = FactReview(**data, provider="mercury", model="mercury-3", checked_at="2026-11-27T00:00:00Z",
                      verification_method="web_sources", sources_checked=True, images_included=0, latency_ms=12)
    key = input_key(body)
    claim = store.claim_many([key])[key]
    assert seed_historical_result(store, claim, prior, "sourced-review")
    store.remember(body, key)
    result = fallback.supplement_review(body, prior)
    assert result.content_harm == prior.content_harm and result.claims[0] == prior.claims[0]
    assert result.claims[1].verdict == ("unverifiable" if mode else "disputed")
    if not mode:
        assert result.review_fallback.resolved_claim_indices == [1]
        assert store.publish_supplement(body, key, 1, result)
        assert not store.publish_supplement(body, key, 1, result)
        published = store.lookup(body)[1].value
        assert published.final_review and published.model_copy(update={"final_review": None}) == result
        assert ResultCache(store.path).read_many([key], FactReview, "sourced-review")[key].value == prior
    else:
        assert result is prior
    assert fallback.supplement_review(body, prior) == result and len(calls) == (1 if mode == "rate_limit" else 2)


def test_completed_inconclusive_follow_up_replaces_interrupted_status(openai_requests):
    calls, options = openai_requests
    options["inconclusive"] = True
    store = ReviewRegistry()
    body = observe(store)
    payload = sourced_prior()
    payload["claims"].append({"claim": "An uncertain construction claim.", "verdict": "unverifiable",
                              "explanation": "The prior search was interrupted.", "source_urls": []})
    original = FactReview(**payload, provider="mercury", model="mercury-3", checked_at="2026-11-27T00:00:00Z",
                          verification_method="web_sources", sources_checked=True, images_included=0, latency_ms=12,
                          claim_research=[{"claim_index": 1, "status": "incomplete", "query": "Search the NPS record", "sources_reviewed": 0}])
    key = input_key(body)
    assert seed_historical_result(store, store.claim_many([key])[key], original, "sourced-review")
    store.remember(body, key)

    assert fallback.process_saved_gap(store)
    result = store.lookup(body)[1].value
    assert result.claims[1].verdict == "unverifiable"
    assert result.claim_research[0].status == "inconclusive"
    assert result.content_harm == original.content_harm
    assert not result.pending_research()
    assert not fallback.process_saved_gap(store) and len(calls) == 2


def test_saved_worker_revisits_a_partly_completed_follow_up(openai_requests):
    calls, options = openai_requests
    store = ReviewRegistry()
    body = observe(store)
    data = sourced_prior()
    data["claims"].extend({"claim": wording, "verdict": "unverifiable",
                           "explanation": "Prior check interrupted.", "source_urls": []}
                          for wording in ("The White House was completed in 1792.", "The original floor plans are public."))
    prior = FactReview(**data, provider="mercury", model="mercury-3", checked_at="2026-11-27T00:00:00Z",
                       verification_method="web_sources", sources_checked=True, images_included=0, latency_ms=12)
    key = input_key(body)
    assert seed_historical_result(store, store.claim_many([key])[key], prior, "sourced-review")
    store.remember(body, key)

    assert fallback.process_saved_gap(store)
    first = store.lookup(body)[1].value
    assert first.claims[1].verdict == "disputed" and not first.pending_research()
    assert first.claim_research[-1].status == "inconclusive"
    assert first.claim_research[-1].claim_index == 2 and first.final_review
    assert not fallback.process_saved_gap(store)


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
    data = sourced_prior()
    data["claims"].append({"claim": "The White House was completed in 1792.", "verdict": "unverifiable",
                           "explanation": "No evidence yet.", "source_urls": []})
    original = FactReview(**data, provider="mercury", model="mercury-3", checked_at="2026-11-27T00:00:00Z",
                          verification_method="web_sources", sources_checked=True, images_included=0, latency_ms=12)
    key = input_key(body)
    assert seed_historical_result(store, store.claim_many([key])[key], original, "sourced-review")
    store.remember(body, key)
    ReviewQuota(get_openai_review_fallback()).block(30)
    assert not fallback.process_saved_gap(store)
    assert not calls and store.lookup(body)[1].value == original
    with store._connection(write=True) as db:
        db.execute("UPDATE review_cooldown SET until=0 WHERE scope='openai_fallback'")
    assert fallback.process_saved_gap(store)
    assert store.lookup(body)[1].value.claims[1].verdict == "disputed"
    assert not fallback.process_saved_gap(store) and len(calls) == 2


def test_openai_retry_uses_its_deadline_instead_of_the_free_reset(openai_requests):
    calls, options = openai_requests
    options["rate_limit"] = True
    ReviewQuota(get_review_settings()).block(daily=True)
    store = ReviewQueue()
    body = observe(store)
    store.snapshot([body.item_id], submit=True)
    assert store.run_once()
    state = store.snapshot([body.item_id]).items[body.item_id]
    assert len(calls) == 1
    assert state.status == "pending" and state.phase == "openai_wait"
    assert state.error_code == "review_openai_rate_limited"
    assert 100 <= state.retry_after_seconds <= 121
    assert not store.run_once()


def test_missing_openai_reviews_can_continue_after_twenty_requests(openai_requests, monkeypatch):
    calls, _ = openai_requests
    quota = ReviewQuota(get_openai_review_fallback())
    assert not quota.cfg.daily_requests
    from app import review_quota
    now = 1800010000.0
    monkeypatch.setattr(review_quota.time, "time", lambda: now)
    # Prior calls count for the day but don't occupy the current minute.
    with quota._connection(write=True) as db:
        db.executemany("INSERT INTO review_calls VALUES (?, ?)", [(quota.scope, now - 61)] * 20)
    ReviewQuota(get_review_settings()).block(daily=True)
    body = observe(ReviewRegistry())
    result = fact_review(body)
    assert result.provider == "openai_fallback" and len(calls) == 2
    unfinished = result.model_copy(update={"claims": [*result.claims, result.claims[0].model_copy(
        update={"verdict": "unverifiable", "claim": "The White House was completed in 1792.", "source_urls": []})]})
    assert fallback.supplement_review(body, unfinished).claims[1].verdict == "disputed"
    assert len(calls) == 4


def test_worker_reconsiders_prior_free_deadline_when_openai_is_enabled(openai_requests, monkeypatch):
    calls, _ = openai_requests
    ReviewQuota(get_review_settings()).block(3600)
    monkeypatch.setenv("REVIEW_OPENAI_FALLBACK", "0")
    store = ReviewQueue()
    body = observe(store)
    store.snapshot([body.item_id], submit=True)
    assert store.run_once()
    assert store.snapshot([body.item_id]).items[body.item_id].retry_after_seconds > 3000
    monkeypatch.setenv("REVIEW_OPENAI_FALLBACK", "1")
    restarted = ReviewQueue()
    assert restarted.run_once()
    result = restarted.snapshot([body.item_id]).items[body.item_id].result
    assert result.fact_check.provider == "openai_fallback" and len(calls) == 2


@pytest.mark.parametrize("provider_cooldown", [False, True])
def test_removed_daily_cap_reconsiders_old_nested_openai_deadlines(openai_requests, monkeypatch, provider_cooldown):
    calls, _ = openai_requests
    monkeypatch.setenv("REVIEW_OPENAI_DAILY_LIMIT", "1")
    ReviewQuota(get_openai_review_fallback()).reserve()
    ReviewQuota(get_review_settings()).block(daily=True)
    store = ReviewQueue()
    body = observe(store)
    store.snapshot([body.item_id], submit=True)
    assert store.run_once()
    deferred = store.snapshot([body.item_id]).items[body.item_id]
    assert deferred.phase == "openai_wait" and deferred.error_code == "review_openai_quota_exhausted"
    assert not calls

    monkeypatch.delenv("REVIEW_OPENAI_DAILY_LIMIT")
    if provider_cooldown:
        ReviewQuota(get_openai_review_fallback()).block(120)
    restarted = ReviewQueue()
    assert restarted.run_once()
    current = restarted.snapshot([body.item_id]).items[body.item_id]
    if provider_cooldown:
        assert current.phase == "openai_wait" and current.error_code == "review_openai_rate_limited"
        assert 100 <= current.retry_after_seconds <= 121
        assert not calls
    else:
        assert current.status == "done" and current.result.fact_check.provider == "openai_fallback"
        assert len(calls) == 2
