"""Capacity recovery must never spend paid credits or discard saved evidence."""
import json

import httpx
import pytest

from app import free_review, review, review_queue
from app.evidence import EvidenceBundle, EvidenceDocument
from app.errors import ServiceError
from app.review_models import ReviewRequest
from app.review_queue import ReviewQueue
from app.review_quota import ReviewQuota, QuotaError
from app.cache import ResultCache
from app.settings import get_settings
from app.settings import get_review_candidates
from test_images import PNG_URL
from test_review_batch import batch_provider, observed


@pytest.fixture
def vision_pool(monkeypatch):
    monkeypatch.setenv("REVIEW_PROVIDER", "mercury")
    monkeypatch.setenv("REVIEW_MODEL", "mercury-3")
    monkeypatch.setenv("REVIEW_GEMINI_API_KEY", "offline-google")
    monkeypatch.setenv("REVIEW_OPENROUTER_API_KEY", "offline-router")
    calls, options = [], {}
    def handle(request):
        data = json.loads(request.content)
        calls.append((request.url.host, data))
        google = request.url.host == "generativelanguage.googleapis.com"
        if google:
            schema = data["generationConfig"]["responseJsonSchema"]
            assert data["contents"][0]["parts"][1]["inlineData"]
        elif request.url.host == "openrouter.ai":
            assert data["model"] == "nvidia/nemotron-3.5-super-vl:free"
            assert data["provider"]["max_price"] == dict(prompt=0, completion=0, request=0, image=0)
            assert data["messages"][1]["content"][1]["image_url"]["url"] == PNG_URL
            schema = data["response_format"]["json_schema"]["schema"]
        else:
            assert request.url.host == "api.groq.com"
            assert data["model"] == "qwen/qwen3.8-27b" and data["reasoning_effort"] == "none"
            assert data["messages"][1]["content"][1]["image_url"]["url"] == PNG_URL
            assert data["response_format"]["json_schema"]["strict"] is True
            assert "provider" not in data
            schema = data["response_format"]["json_schema"]["schema"]
        if "queries" in schema["properties"]:
            from test_reader import direct_scopes
            value = dict(claims=["Apollo 11 landed in 1969."], queries=["NASA Apollo date"], scope_tests=direct_scopes(["Apollo 11 landed in 1969."]),
                         no_verifiable_claim=False, needs_context=False, coverage_note="")
            if "screenshot_transcripts" in schema["properties"]:
                value["screenshot_transcripts"] = []
        else:
            value = dict(summary="A historical statement.", verdict="supported", explanation="NASA records the date.",
                claims=[dict(claim_index=0, verdict="supported", evidence_basis="direct_support",
                             explanation="NASA records the date.", evidence_ids=["INVENTED" if options.get("bad_source") else "S1P1"])],
                content_harm=dict(score=0, rationale="No harmful content.", findings=[], limitations=[],
                                  images_assessed=not options.get("ignored_image", False)))
        if google:
            return httpx.Response(200, json={"candidates": [{"finishReason": "STOP", "content": {"parts": [{"text": json.dumps(value)}]}}]})
        return httpx.Response(200, json={"choices": [{"finish_reason": "stop", "message": {"content": json.dumps(value)}}],
                                        "usage": options.get("usage", {"total_tokens": 1200})})
    monkeypatch.setattr(free_review, "_http_client", lambda **kw: httpx.Client(transport=httpx.MockTransport(handle), **kw))
    monkeypatch.setattr(free_review, "retrieve", lambda queries: EvidenceBundle(documents=[EvidenceDocument(
        url="https://www.nasa.gov/apollo11/", title="NASA", text="Apollo 11 landed on the Moon on July 20, 1969.",
        retrieved_at="2026-11-27T00:00:00Z")]))
    return calls, options


@pytest.mark.parametrize("after_plan", [False, True])
def test_free_vision_fallback_preserves_plan_sources_and_final_cache(vision_pool, monkeypatch, after_plan):
    monkeypatch.setenv("REVIEW_VISION_DAILY_LIMIT", "1")
    candidates = get_review_candidates(vision=True)
    assert candidates[1].daily_requests == 50  # Independent of Mercury's allowance.
    if not after_plan:
        ReviewQuota(candidates[0]).block(daily=True)
    body = ReviewRequest(text="Apollo 11 landed in 1969.", image_urls=[PNG_URL])
    result = review.review_item(body)
    assert result.error_code is None
    assert result.fact_check.provider == "openrouter_free"
    assert result.fact_check.images_included == 1 and result.fact_check.content_harm.images_assessed
    assert result.fact_check.sources_checked and result.fact_check.evidence_audit
    assert len(vision_pool[0]) == 2  # One plan and one synthesis, even across services.
    assert sum(host == "generativelanguage.googleapis.com" for host, _ in vision_pool[0]) == int(after_plan)
    assert review.review_item(body).fact_check.cached
    assert len(vision_pool[0]) == 2


def test_all_free_services_wait_until_earliest_reset_without_downloading(vision_pool, monkeypatch):
    google, router = get_review_candidates(vision=True)
    ReviewQuota(google).block(daily=True)
    ReviewQuota(router).block(90)
    monkeypatch.setattr(free_review, "image_parts", lambda body: pytest.fail("Downloaded during quota wait"))
    with pytest.raises(QuotaError) as caught:
        free_review.free_review(ReviewRequest(text="Image claim", image_urls=[PNG_URL]))
    assert caught.value.code == "review_rate_limited" and 1 <= caught.value.retry_after <= 90
    assert not vision_pool[0]


@pytest.mark.parametrize("invalid", ["bad_source", "ignored_image"])
def test_fallback_retains_evidence_and_image_validation(vision_pool, invalid):
    ReviewQuota(get_review_candidates(vision=True)[0]).block(daily=True)
    vision_pool[1][invalid] = True
    result = review.review_item(ReviewRequest(text="Apollo 11 landed in 1969.", image_urls=[PNG_URL]))
    assert result.error_code == "agent_invalid_response"
    assert result.fact_check is None


def test_quota_waits_do_not_exhaust_attempts_and_resume_after_restart(batch_provider, monkeypatch):
    original = review_queue.batch_review
    count = 0
    def limited(bodies, complete, progress):
        nonlocal count
        count += 1
        if count <= 4:
            for key in bodies:
                complete(key, QuotaError("review_rate_limited", 60))
        else:
            original(bodies, complete, progress)
    monkeypatch.setattr(review_queue, "batch_review", limited)
    store = ReviewQueue()
    observed(store, 1)
    store.snapshot(["1"], submit=True)
    for _ in range(4):
        assert store.run_once()
        state = store.snapshot(["1"]).items["1"]
        assert state.status == "pending" and state.phase == "rate_wait" and state.retry_after_seconds > 0
        assert not store.run_once()
        with store._connection(write=True) as db:
            assert db.execute("SELECT attempts FROM review_queue").fetchone()[0] == 0
            db.execute("UPDATE jobs SET retry_at=0")
        store = ReviewQueue()
    assert store.run_once()
    assert store.snapshot(["1"]).items["1"].status == "done"


def test_legacy_quota_recovery_is_worker_only_and_preserves_completed_results(batch_provider):
    store = ReviewQueue()
    observed(store, 2)
    store.snapshot(["1"], submit=True)
    store.run_once()
    store.snapshot(["2"], submit=True)
    with store._connection(write=True) as db:
        db.execute("UPDATE review_queue SET state='error',phase='failed',error_code='review_quota_exhausted',attempts=3")
        db.execute("UPDATE jobs SET retry_at=9999999999")
        saved = [tuple(row) for row in db.execute("SELECT * FROM results")]
    restarted = ReviewQueue()
    assert restarted.snapshot(["2"]).items["2"].status == "error"
    with store._connection() as db:
        assert db.execute("SELECT count(*) FROM review_queue WHERE state='pending'").fetchone()[0] == 0
    assert restarted.run_once()
    assert all(v.status == "done" for v in restarted.snapshot(["1", "2"]).items.values())
    with store._connection() as db:
        assert all(tuple(db.execute("SELECT * FROM results WHERE key=?", (row[0],)).fetchone()) == row for row in saved)


def test_post_work_precedes_older_image_comments(batch_provider, monkeypatch):
    store = ReviewQueue()
    comment = ReviewRequest(item_id="1", text="An older image comment", item_type="comment", image_urls=[PNG_URL])
    post = ReviewRequest(item_id="2", text="A newer post", item_type="post")
    store.observe([comment, post])
    store.snapshot(["1", "2"], submit=True)
    seen = []
    def capture(bodies, complete, progress):
        seen.extend(body.item_id for body in bodies.values())
        for key in bodies:
            complete(key, ServiceError("agent_invalid_response"))
    monkeypatch.setattr(review_queue, "batch_review", capture)
    store.run_once()
    assert seen == ["2"]


def test_stage_and_final_cache_backoff_keep_provider_reset(vision_pool):
    body = ReviewRequest(text="A factual image claim", image_urls=[PNG_URL])
    for cfg in get_review_candidates(vision=True):
        ReviewQuota(cfg).block(3600)
    first = review.review_item(body)
    second = review.review_item(body)
    assert first.error_code == second.error_code == "review_rate_limited"
    assert first.retry_after_seconds >= 3500 and second.retry_after_seconds >= 3500
    store = ResultCache(get_settings().cache_path)
    claim = store.claim_many(["stage-test"])["stage-test"]
    store.fail(claim, "review_quota_exhausted", retry_delay=7200)
    with pytest.raises(QuotaError) as caught:
        free_review._stage("stage-test", "free-review-plan", free_review.ReviewPlan,
                           lambda: pytest.fail("Repeated a stage during its cooldown"))
    assert caught.value.retry_after >= 7100


def test_image_worker_prefers_due_image_replies_and_leaves_post_worker_available(batch_provider, monkeypatch):
    store = ReviewQueue()
    ordered = [
        ReviewRequest(item_id="1", text="An older text comment", item_type="comment"),
        ReviewRequest(item_id="2", text="A post", item_type="post"),
        ReviewRequest(item_id="3", text="", item_type="comment", media_present=True),
        ReviewRequest(item_id="4", text="", item_type="comment", image_urls=[PNG_URL], media_present=True),
        ReviewRequest(item_id="5", text="A post with an image", item_type="post", image_urls=[PNG_URL]),
    ]
    store.observe(ordered)
    store.snapshot(["1", "2", "3", "4", "5"], submit=True)
    seen = []

    def capture(bodies, complete, progress):
        seen.append([body.item_id for body in bodies.values()])
        for key in bodies:
            complete(key, ServiceError("agent_invalid_response"))

    monkeypatch.setattr(review_queue, "batch_review", capture)
    assert store.run_once(prioritize_images=True)
    assert seen == [["4"]]
    # The default worker still takes a post and the image worker respects the
    # image reply's retry deadline when it falls back to other available work.
    assert store.run_once()
    assert store.run_once(prioritize_images=True)
    assert seen == [["4"], ["2"], ["5"]]
    assert store.snapshot(["4"]).items["4"].phase == "retrying"
