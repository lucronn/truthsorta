import json
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace

import httpx
import pytest

from app import free_review, review, review_quota
from app.groq_review import ProviderInputError, duration, rate_limit, request_body
from app.review_models import ReviewRequest
from app.review_quota import QuotaError, ReviewQuota
from app.review_queue import ReviewQueue
from app.settings import get_review_candidates
from test_images import PNG_URL
from test_review_capacity import vision_pool


@pytest.fixture
def groq_pool(vision_pool, monkeypatch):
    monkeypatch.setenv("REVIEW_GROQ_API_KEY", "offline-groq")
    monkeypatch.setenv("REVIEW_GROQ_FREE_TIER", "1")
    now = [1800000000.0]
    monkeypatch.setattr(review_quota.time, "time", lambda: now[0])
    candidates = get_review_candidates(vision=True)
    assert [c.provider for c in candidates] == ["gemini_free", "openrouter_free", "groq_free"]
    for cfg in candidates[:2]:
        ReviewQuota(cfg).block(daily=True)
    return vision_pool, now, candidates[-1]


def test_third_service_keeps_plan_and_final_cache_across_token_wait(groq_pool):
    (calls, _), now, cfg = groq_pool
    body = ReviewRequest(text="Apollo 11 landed in 1969.", image_urls=[PNG_URL])
    first = review.review_item(body)
    assert first.error_code == "review_rate_limited" and len(calls) == 1
    assert first.fact_check is None
    now[0] += 61
    final = review.review_item(body)
    assert final.error_code is None
    assert final.fact_check.provider == "groq_free" and final.fact_check.model == cfg.model
    assert final.fact_check.content_harm.images_assessed and final.fact_check.images_included == 1
    assert final.fact_check.sources_checked and final.fact_check.evidence_audit
    assert len(calls) == 2 and all(host == "api.groq.com" for host, _ in calls)
    assert review.review_item(body).fact_check.cached and len(calls) == 2
    with ReviewQuota(cfg)._connection() as db:
        assert db.execute("SELECT sum(tokens) FROM review_tokens").fetchone()[0] == 2400


def test_third_service_requires_explicit_free_account_confirmation(vision_pool, monkeypatch):
    monkeypatch.setenv("REVIEW_GROQ_API_KEY", "offline-groq")
    assert len(get_review_candidates(vision=True)) == 2
    monkeypatch.setenv("REVIEW_GROQ_FREE_TIER", "1")
    cfg = get_review_candidates(vision=True)[-1]
    assert cfg.provider == "groq_free" and "offline-groq" not in repr(cfg)
    assert cfg.tokens_per_minute == 8000 and cfg.tokens_per_day == 200000
    assert len(get_review_candidates(vision=False)) == 0  # No Mercury key in this fixture.


def test_new_service_wakes_waiting_queue_without_resetting_service_quotas(vision_pool, monkeypatch):
    now = [1800000000.0]
    monkeypatch.setattr(review_quota.time, "time", lambda: now[0])
    for cfg in get_review_candidates(vision=True):
        ReviewQuota(cfg).block(daily=True)
    body = ReviewRequest(item_id="123", text="Apollo 11 landed in 1969.", image_urls=[PNG_URL])
    store = ReviewQueue()
    store.observe([body])
    store.snapshot(["123"], submit=True)
    store.run_once()
    assert store.snapshot(["123"]).items["123"].phase == "quota_wait"
    assert not ReviewQueue().run_once()  # Same pool respects the existing reset.
    monkeypatch.setenv("REVIEW_GROQ_API_KEY", "offline-groq")
    monkeypatch.setenv("REVIEW_GROQ_FREE_TIER", "1")
    restarted = ReviewQueue()
    assert restarted.run_once()  # No waiting for the former providers' reset.
    assert restarted.snapshot(["123"]).items["123"].phase == "rate_wait"
    now[0] += 61
    assert restarted.run_once()
    assert restarted.snapshot(["123"]).items["123"].result.fact_check.provider == "groq_free"
    for cfg in get_review_candidates(vision=True)[:2]:
        with pytest.raises(QuotaError):
            ReviewQuota(cfg).check()


def test_four_images_wait_for_compatible_service_without_call_or_download(groq_pool, monkeypatch):
    (calls, _), _, _ = groq_pool
    monkeypatch.setattr(free_review, "image_parts", lambda _: pytest.fail("Downloaded ineligible images"))
    with pytest.raises(QuotaError) as error:
        free_review.free_review(ReviewRequest(text="Four images", image_urls=[PNG_URL] * 4))
    assert error.value.code == "review_quota_exhausted" and not calls


def test_request_budget_preserves_full_content_and_schema(groq_pool):
    cfg = groq_pool[-1]
    payload = {"text": "Exact original words.", "evidence": "The original source passage."}
    images = [{"inlineData": {"mimeType": "image/png", "data": PNG_URL.split(",")[1]}}]
    schema = {"type": "object", "additionalProperties": False, "properties": {}}
    body, cost = request_body("Read the whole input.", payload, images, schema, "Review", 8500, cfg)
    assert cost <= 8000 and 1024 <= body["max_completion_tokens"] <= 3584
    assert json.loads(body["messages"][1]["content"][0]["text"]) == payload
    assert body["response_format"]["json_schema"]["schema"] == schema
    with pytest.raises(ProviderInputError):
        request_body("Read the whole input.", {"text": "A" * 30000}, images, schema, "Review", 8500, cfg)


def test_large_source_bundle_keeps_primary_quota_wait_and_saved_plan(groq_pool, monkeypatch):
    from app.evidence import EvidenceBundle, EvidenceDocument
    (calls, _), now, _ = groq_pool
    monkeypatch.setattr(free_review, "retrieve", lambda _: EvidenceBundle(documents=[EvidenceDocument(
        url="https://www.nasa.gov/apollo11/", title="NASA", text="NASA lunar mission evidence. " * 300,
        retrieved_at="2026-11-27T00:00:00Z")]))
    body = ReviewRequest(text="Apollo 11 landed in 1969.", image_urls=[PNG_URL])
    with pytest.raises(QuotaError) as error:
        free_review.free_review(body)
    assert error.value.code == "review_quota_exhausted" and len(calls) == 1
    now[0] += 61
    with pytest.raises(QuotaError):
        free_review.free_review(body)
    assert len(calls) == 1  # Saved plan reused; the full source bundle was not cut.


def test_token_reservations_are_atomic_and_survive_restart(groq_pool):
    cfg = groq_pool[-1]
    def reserve(_):
        try:
            return ReviewQuota(cfg).reserve(4000)
        except QuotaError:
            return None
    with ThreadPoolExecutor(max_workers=4) as pool:
        reservations = [v for v in pool.map(reserve, range(4)) if v]
    assert len(reservations) == 2
    with pytest.raises(QuotaError):
        ReviewQuota(cfg).check()
    quota = ReviewQuota(cfg)
    quota.settle(reservations[0], 1000)
    quota.reserve(3000)
    with quota._connection() as db:
        assert db.execute("SELECT sum(tokens) FROM review_tokens").fetchone()[0] == 8000


def test_daily_token_cap_and_invalid_usage_do_not_release_capacity(groq_pool):
    _, now, cfg = groq_pool
    cfg = replace(cfg, tokens_per_day=10000)
    quota = ReviewQuota(cfg)
    reservation = quota.reserve(6000)
    for invalid in [None, True, 0, -1, "1", 999999999]:
        quota.settle(reservation, invalid)
    now[0] += 61
    with pytest.raises(QuotaError) as error:
        ReviewQuota(cfg).reserve(5000)
    assert error.value.code == "review_quota_exhausted"
    # If actual usage exceeded the estimate, retain that higher usage too.
    quota.settle(reservation, 7000)
    with quota._connection() as db:
        assert db.execute("SELECT tokens FROM review_tokens").fetchone()[0] == 7000


@pytest.mark.parametrize("header,expected", [("2m59.56s", 180), ("1h2m", 3720), ("1500ms", 2), ("12", 12), ("nan", None), ("-1", None), ("no-reset", None)])
def test_upstream_reset_duration(header, expected):
    assert duration(header) == expected


def test_upstream_daily_reset_is_honored_exactly(groq_pool):
    quota = ReviewQuota(groq_pool[-1])
    error = rate_limit(httpx.Response(429, headers={"retry-after": "123", "x-ratelimit-remaining-requests": "0"},
        json={"error": {"message": "Requests per day exceeded"}}), quota)
    assert error.code == "review_quota_exhausted" and error.retry_after == 123
    with pytest.raises(QuotaError) as caught:
        ReviewQuota(groq_pool[-1]).check()
    assert caught.value.retry_after == 123


def test_upstream_oversized_input_does_not_block_other_items(groq_pool):
    quota = ReviewQuota(groq_pool[-1])
    with pytest.raises(ProviderInputError):
        rate_limit(httpx.Response(429, json={"error": {"message": "Request too large for model"}}), quota)
    quota.check()


@pytest.mark.parametrize("usage", [None, "invalid", {}, {"total_tokens": -1}])
def test_unknown_usage_retains_reservation_without_discarding_valid_plan(groq_pool, usage):
    (_, options), _, cfg = groq_pool
    options["usage"] = usage
    images = [{"inlineData": {"mimeType": "image/png", "data": PNG_URL.split(",")[1]}}]
    plan = free_review._generate(free_review._PLAN, {"text": "An image"}, images,
                                free_review.ReviewPlan, cap=25, tokens=4400, cfg=cfg)
    assert plan.claims
    with ReviewQuota(cfg)._connection() as db:
        assert db.execute("SELECT tokens FROM review_tokens").fetchone()[0] > 1200


@pytest.mark.parametrize("invalid", ["ignored_image", "bad_source"])
def test_groq_results_still_require_images_and_valid_evidence(groq_pool, invalid):
    (_, options), now, _ = groq_pool
    body = ReviewRequest(text="Apollo 11 landed in 1969.", image_urls=[PNG_URL])
    assert review.review_item(body).error_code == "review_rate_limited"
    options[invalid] = True
    now[0] += 61
    result = review.review_item(body)
    assert result.error_code == "agent_invalid_response" and result.fact_check is None
