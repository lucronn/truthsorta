import json
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from itertools import product

import httpx
import pytest
from fastapi.testclient import TestClient

from app import free_review, review_batch, review_queue, main
from conftest import seed_historical_result
from app.errors import ServiceError
from app.evidence import EvidenceBundle, EvidenceDocument
from app.review_models import ReviewRequest, FactReview
from app.review_queue import ReviewQueue
from app.review_registry import publication_key
from app.settings import get_review_settings
from test_free_review import free_provider
from test_images import PNG_URL
from test_reader import detailed_harm, direct_scopes


@pytest.fixture
def batch_provider(monkeypatch):
    monkeypatch.setenv("REVIEW_PROVIDER", "mercury")
    monkeypatch.setenv("REVIEW_MODEL", "mercury-3")
    monkeypatch.setenv("REVIEW_MERCURY_API_KEY", "offline-key")
    calls, searches = [], []
    options = {}
    def handle(request):
        data = json.loads(request.content)
        calls.append(data)
        google = request.url.host == "generativelanguage.googleapis.com"
        if google:
            payload = json.loads(data["contents"][0]["parts"][0]["text"])
            instruction = data["systemInstruction"]["parts"][0]["text"]
        else:
            assert request.url.host == "api.inceptionlabs.ai"
            assert data["reasoning_effort"] == "low" and data["temperature"] == 0.5
            assert "provider" not in data and "tools" not in data
            if options.get("primary_down"):
                return httpx.Response(503, json={"error": "Unavailable"})
            payload = json.loads(data["messages"][1]["content"])
            instruction = data["messages"][0]["content"]
        results = []
        planning = "Plan a source-backed" in instruction
        for index, item in enumerate(payload["items"]):
            if planning:
                value = {"claims": ["Apollo 11 landed in 1969."], "queries": ([f"query {index}-{i}" for i in range(4)] if options.get("distinct_queries") else ["NASA Apollo 11 date"]),
                         "no_verifiable_claim": False, "needs_context": False, "coverage_note": "",
                         "scope_tests": direct_scopes(["Apollo 11 landed in 1969."]), **options.get("contextual", {})}
            else:
                value = {"summary": "A historical statement.", "verdict": "supported", "explanation": "NASA records the date.",
                         "claims": [{"claim_index": 0, "verdict": "supported", "evidence_basis": "direct_support",
                                     "explanation": "NASA records July 20, 1969.", "evidence_ids": ["S1P1"]}],
                         "content_harm": {"score": 0, "rationale": "No harmful content.", "findings": [],
                                          "limitations": [], "images_assessed": False}}
                if options.get("bad") == index:
                    value["claims"][0]["evidence_ids"] = ["INVENTED"]
                if options.get("bad_anchor") == index:
                    harm = detailed_harm("This excerpt is absent.", score=70, level="critical")
                    value["content_harm"] = {k: v for k, v in harm.items() if k not in {"level", "categories"}}
                if options.get("no_evidence"):
                    value["claims"][0].update(verdict="unverifiable", evidence_basis="no_evidence", evidence_ids=[])
                if options.get("malformed") == index:
                    value = {"broken": True}
            results.append({"key": item["key"], "result": value})
        if options.get("duplicate") and not planning:
            results.append(results[0])
        if google:
            return httpx.Response(200, json={"candidates": [{"finishReason": "STOP", "content": {"parts": [{"text": json.dumps({"items": results})}]}}]})
        return httpx.Response(200, json={"choices": [{"finish_reason": "stop", "message": {"content": json.dumps({"items": results})}}]})
    monkeypatch.setattr(free_review, "_http_client", lambda **kw: httpx.Client(transport=httpx.MockTransport(handle), **kw))
    def retrieve(queries):
        searches.extend(queries)
        return EvidenceBundle(documents=[EvidenceDocument(url="https://www.nasa.gov/apollo11/", title="NASA",
            text="Apollo 11 landed on the Moon on July 20, 1969.", retrieved_at="2026-11-26T00:00:00+00:00")])
    monkeypatch.setattr(review_batch, "retrieve", retrieve)
    return calls, searches, options


def observed(store, count=8):
    bodies = [ReviewRequest(item_id=str(i + 1), post_id=str(i + 1), text=f"Apollo 11 landed in 1969. Item {i}.") for i in range(count)]
    store.observe(bodies)
    return bodies


def test_mercury_plan_schema_enforces_direct_or_two_context_queries(batch_provider):
    calls, _, _ = batch_provider
    review_batch._batch_generate(free_review._PLAN, {"a": {"item": {"text": "A dated claim."}}},
                                 free_review.ReviewPlan, tokens=4400, cfg=get_review_settings())
    definition = calls[0]["response_format"]["json_schema"]["schema"]["$defs"]["ScopeTest"]
    for kinds in product(("null", "string"), repeat=3):
        dimensions = dict(zip(("metric", "group", "timeframe"), kinds))
        routes = [branch["properties"] for branch in definition["anyOf"]
                  if all(branch["properties"][field].get("type", kind) == kind for field, kind in dimensions.items())]
        assert len(routes) == 1
        query_kind = "string" if "null" in kinds else "null"
        assert [routes[0][name]["type"] for name in ("baseline_query", "counter_query")] == [query_kind, query_kind]


def test_eight_reviews_share_searches_and_reuse_completed_results(batch_provider):
    calls, searches, _ = batch_provider
    store = ReviewQueue()
    bodies = observed(store)
    ids = [b.item_id for b in bodies]
    assert all(s.status == "pending" for s in store.snapshot(ids, submit=True).items.values())
    assert calls == []
    store.run_once()
    result = store.snapshot(ids)
    assert all(s.status == "done" for s in result.items.values())
    assert all(s.result.fact_check.provider == "mercury" for s in result.items.values())
    assert len(calls) == 2
    assert sorted(searches) == ["Apollo 11 landed in 1969", "NASA Apollo 11 date"]
    store.snapshot(ids, submit=True)
    assert not store.run_once()
    assert len(calls) == 2


def test_presidential_prompt_scope_is_per_item_in_a_batch(batch_provider):
    calls, _, _ = batch_provider
    store = ReviewQueue()
    post = ReviewRequest(item_id="1", text="Apollo 11 landed in 1969.",
                         context="Author: @realDonaldTrump. Posted: 2026-11-26T00:00:00Z. ")
    comment = ReviewRequest(item_id="2", post_id="1", item_type="comment",
                            text="Apollo 11 landed in 1969, as the parent says.", context=f"Parent post: {post.text}")
    store.observe([post, comment])
    store.snapshot(["1", "2"], submit=True)
    assert store.run_once()
    assert all(item.status == "done" for item in store.snapshot(["1", "2"]).items.values())
    assert len(calls) == 2
    for request in calls:
        assert "PRESIDENTIAL POSTS" in request["messages"][0]["content"]
        payload = json.loads(request["messages"][1]["content"])
        items = [row.get("item", row) for row in payload["items"]]
        assert {item["item_type"]: item["presidential_post"] for item in items} == {"post": True, "comment": False}


@pytest.mark.parametrize("mode", ["bad", "malformed", "duplicate"])
def test_partial_batch_commits_valid_neighbors(batch_provider, mode):
    calls, _, options = batch_provider
    options[mode] = True if mode == "duplicate" else 0
    store = ReviewQueue()
    bodies = observed(store, 3)
    store.snapshot([b.item_id for b in bodies], submit=True)
    store.run_once()
    states = list(store.snapshot([b.item_id for b in bodies]).items.values())
    assert [s.status for s in states].count("done") == 2
    assert [s.status for s in states].count("pending") == 1
    assert next(s for s in states if s.status == "pending").phase == "retrying"
    assert len(calls) == 2
    assert sum(bool(store.read_many([publication_key(b)], FactReview, "sourced-review")) for b in bodies) == 2


def test_invalid_harm_excerpt_retries_without_saving_the_comment(batch_provider):
    _, _, options = batch_provider
    options["bad_anchor"] = 0
    body = ReviewRequest(item_id="2", post_id="1", text="Apollo 11 landed in 1969.", item_type="comment")
    store = ReviewQueue()
    store.observe([body])
    store.snapshot(["2"], submit=True)
    assert store.run_once()
    state = store.snapshot(["2"]).items["2"]
    assert (state.status, state.phase, state.error_code) == ("pending", "retrying", "agent_invalid_response")
    assert store.lookup(body) is None
    assert not store.read_many([publication_key(body)], FactReview, "sourced-review")


def test_restart_and_expired_lease_recovery(batch_provider):
    store = ReviewQueue()
    bodies = observed(store, 2)
    ids = [b.item_id for b in bodies]
    store.snapshot(ids, submit=True)
    abandoned = store.claim_many([publication_key(bodies[0])])[publication_key(bodies[0])]
    replacement = ReviewQueue()
    replacement.run_once()
    assert len(batch_provider[0]) == 2
    with store._connection(write=True) as db:
        db.execute("UPDATE jobs SET lease_until=0 WHERE key=?", (abandoned.key,))
    replacement.run_once()
    assert all(s.status == "done" for s in replacement.snapshot(ids).items.values())
    value = replacement.lookup(bodies[0])[1].value
    assert not seed_historical_result(store, abandoned, value, "sourced-review")


def test_saved_result_not_blocked_by_new_work_and_polling_read_only(batch_provider, monkeypatch):
    store = ReviewQueue()
    bodies = observed(store, 2)
    store.snapshot(["1"], submit=True)
    store.run_once()
    started, release = threading.Event(), threading.Event()
    original = review_queue.batch_review
    def blocked(*args):
        started.set()
        assert release.wait(5)
        original(*args)
    monkeypatch.setattr(review_queue, "batch_review", blocked)
    store.snapshot(["2"], submit=True)
    with ThreadPoolExecutor() as pool:
        future = pool.submit(store.run_once)
        assert started.wait(2)
        before = len(batch_provider[0])
        start = time.perf_counter()
        result = store.snapshot(["1", "2"])
        assert time.perf_counter() - start < 0.5
        assert result.items["1"].status == "done" and result.items["2"].status == "pending"
        with store._connection() as db:
            jobs_before = [tuple(row) for row in db.execute("SELECT * FROM jobs")]
        store.snapshot(["2"])
        with store._connection() as db:
            assert jobs_before == [tuple(row) for row in db.execute("SELECT * FROM jobs")]
        assert len(batch_provider[0]) == before
        release.set()
        future.result()


def test_concurrent_workers_share_final_fences(batch_provider):
    store = ReviewQueue()
    bodies = observed(store)
    store.snapshot([b.item_id for b in bodies], submit=True)
    with ThreadPoolExecutor() as pool:
        list(pool.map(lambda _: ReviewQueue().run_once(), range(2)))
    assert len(batch_provider[0]) == 2
    assert all(s.status == "done" for s in store.snapshot([b.item_id for b in bodies]).items.values())


def test_changed_content_and_unknown_ids_do_not_queue(batch_provider):
    store = ReviewQueue()
    bodies = observed(store, 1)
    store.snapshot(["1"], submit=True)
    store.run_once()
    store.observe([bodies[0].model_copy(update={"text": "Changed"})])
    result = store.snapshot(["1", "2"], submit=True)
    assert result.items["1"].error_code == "review_content_changed"
    assert result.items["2"].error_code == "review_item_unknown"
    assert not store.run_once()


def test_quota_error_persists_without_retry_loop(batch_provider, monkeypatch):
    monkeypatch.setenv("REVIEW_DAILY_REQUEST_LIMIT", "1")
    store = ReviewQueue()
    observed(store, 1)
    store.snapshot(["1"], submit=True)
    store.run_once()
    for _ in range(3):
        state = store.snapshot(["1"], submit=True).items["1"]
        assert state.status == "pending" and state.phase == "quota_wait"
        assert state.error_code == "review_quota_exhausted" and state.retry_after_seconds > 0
        assert not store.run_once()
    assert len(batch_provider[0]) == 1


def test_routine_and_identical_items_use_no_duplicate_work(batch_provider):
    store = ReviewQueue()
    bodies = [ReviewRequest(item_id="1", text="Thank you sir", item_type="comment"),
              ReviewRequest(item_id="2", text="Thank you sir", item_type="comment")]
    store.observe(bodies)
    store.snapshot(["1", "2"], submit=True)
    store.run_once()
    states = store.snapshot(["1", "2"])
    assert all(s.result.disposition == "skipped" for s in states.items.values())
    assert batch_provider[0] == []


def test_startup_workers_finish_durable_jobs_without_request_wait(batch_provider):
    store = ReviewQueue()
    observed(store, 2)
    # Work submitted before startup must be discovered by the lifespan workers.
    store.snapshot(["1", "2"], submit=True)
    with TestClient(main.create_app()) as api:
        deadline = time.monotonic() + 3
        while time.monotonic() < deadline:
            states = api.post("/reviews/lookup", json={"item_ids": ["1", "2"]}).json()["items"]
            if all(s["status"] == "done" for s in states.values()):
                break
            time.sleep(0.03)
        assert all(s["status"] == "done" for s in states.values())
    assert len(batch_provider[0]) == 2


def test_api_batch_validation_and_lookup_do_not_enqueue(batch_provider):
    store = ReviewQueue()
    observed(store, 1)
    api = TestClient(main.create_app())
    assert api.post("/reviews/lookup", json={"item_ids": ["1"]}).json()["items"]["1"]["error_code"] == "cached_review_missing"
    assert not store.run_once()
    assert api.post("/reviews/batch", json={"item_ids": ["1"]}).json()["items"]["1"]["status"] == "pending"
    assert api.post("/reviews/batch", json={"item_ids": ["1"] * 101}).status_code == 422
    assert api.post("/reviews/batch", json={"item_ids": ["not-an-id"]}).status_code == 422
    store.run_once()
    assert api.post("/reviews/lookup", json={"item_ids": ["1"]}).json()["items"]["1"]["status"] == "done"


def test_mercury_vision_uses_separate_google_limits(batch_provider, monkeypatch):
    monkeypatch.setenv("REVIEW_GEMINI_API_KEY", "google-offline-key")
    monkeypatch.setenv("REVIEW_DAILY_REQUEST_LIMIT", "5000")
    cfg = get_review_settings(vision=True)
    assert cfg.provider == "gemini_free" and cfg.daily_requests == 250
    assert cfg.model == "gemini-3.5-flash-lite" and cfg.api_key == "google-offline-key"
    assert get_review_settings().provider == "mercury"


def test_every_items_queries_are_retrieved_without_first_four_truncation(batch_provider):
    batch_provider[2]["distinct_queries"] = True
    store = ReviewQueue()
    observed(store, 2)
    store.snapshot(["1", "2"], submit=True)
    store.run_once()
    assert set(batch_provider[1]) == {"Apollo 11 landed in 1969", *(f"query {i}-{j}" for i in range(2) for j in range(4))}
    assert all(s.status == "done" for s in store.snapshot(["1", "2"]).items.values())


def test_mercury_image_job_actually_calls_google(free_provider, monkeypatch):
    calls, _, data, _ = free_provider
    monkeypatch.setenv("REVIEW_PROVIDER", "mercury")
    monkeypatch.setenv("REVIEW_MODEL", "mercury-3")
    data["content_harm"]["images_assessed"] = True
    store = ReviewQueue()
    store.observe([ReviewRequest(item_id="1", text="Apollo 11 landed in 1969.", image_urls=[PNG_URL])])
    store.snapshot(["1"], submit=True)
    store.run_once()
    state = store.snapshot(["1"]).items["1"]
    assert state.status == "done" and state.result.fact_check.provider == "gemini_free"
    assert state.result.fact_check.images_included == 1 and len(calls) == 2
    assert calls[0]["generationConfig"]["thinkingConfig"] == {"thinkingLevel": "minimal"}
    with store._connection() as db:
        assert {row[0] for row in db.execute("SELECT scope FROM review_calls")} == {"gemini_free:gemini-3.5-flash-lite"}


def test_large_evidence_bounded_and_disclosed():
    bundle = EvidenceBundle(documents=[EvidenceDocument(url=f"https://example.com/{i}", title=f"Source {i}",
        text="a" * 9000, retrieved_at="2026-11-26T00:00:00Z") for i in range(12)])
    bounded = review_batch._bounded_evidence(bundle)
    assert sum(len(d.text) for d in bounded.documents) <= 24000
    assert len(bounded.documents) == 12
    assert "shortened" in bounded.limitations[0]


def test_saved_results_keep_provenance_after_provider_change(batch_provider, monkeypatch):
    store = ReviewQueue()
    observed(store, 1)
    store.snapshot(["1"], submit=True)
    store.run_once()
    original = store.snapshot(["1"]).items["1"].result.fact_check
    monkeypatch.setenv("REVIEW_PROVIDER", "gemini_free")
    monkeypatch.setenv("REVIEW_MODEL", "gemini-3.5-flash-lite")
    result = store.snapshot(["1"], submit=True).items["1"].result.fact_check
    assert result.model == original.model and result.checked_at == original.checked_at and result.cached
    assert not store.run_once() and len(batch_provider[0]) == 2


def test_failed_query_preserves_other_queries(batch_provider, monkeypatch):
    batch_provider[2]["distinct_queries"] = True
    original = review_batch.retrieve
    def partial(queries):
        if queries == ["query 0-0"]:
            raise ServiceError("evidence_unavailable")
        return original(queries)
    monkeypatch.setattr(review_batch, "retrieve", partial)
    store = ReviewQueue()
    observed(store, 1)
    store.snapshot(["1"], submit=True)
    store.run_once()
    result = store.snapshot(["1"]).items["1"].result
    assert result and result.fact_check.sources_checked
    assert any("unavailable" in n for n in result.fact_check.content_harm.limitations)
    assert len(batch_provider[1]) == 4


def test_all_queries_unavailable_still_completes_unverified_review(batch_provider, monkeypatch):
    batch_provider[2]["no_evidence"] = True
    def failed(_):
        raise ServiceError("evidence_unavailable")
    monkeypatch.setattr(review_batch, "retrieve", failed)
    store = ReviewQueue()
    observed(store, 1)
    store.snapshot(["1"], submit=True)
    store.run_once()
    state = store.snapshot(["1"]).items["1"]
    assert state.status == "done"
    assert state.result.fact_check.verdict == "unverifiable"
    assert not state.result.fact_check.sources_checked
    assert state.result.harm_composition.factuality_risk == 5
    assert state.result.harm_composition.claim_risks[0].editorial_label == "unsupported"
    assert state.result.harm_composition.graded_at


def test_transient_retry_survives_restart_and_reuses_completed_stages(batch_provider):
    calls, searches, options = batch_provider
    options["malformed"] = 0
    store = ReviewQueue()
    observed(store, 1)
    store.snapshot(["1"], submit=True)
    store.run_once()
    state = store.snapshot(["1"]).items["1"]
    assert state.phase == "retrying" and state.retry_after_seconds > 0
    assert not store.run_once()
    with store._connection(write=True) as db:
        db.execute("UPDATE jobs SET retry_at=0")
    options.clear()
    restarted = ReviewQueue()
    assert restarted.run_once()
    assert restarted.snapshot(["1"]).items["1"].status == "done"
    assert len(calls) == 3 and len(searches) == 2


def test_automatic_retry_stops_after_three_attempts(batch_provider):
    batch_provider[2]["malformed"] = 0
    store = ReviewQueue()
    observed(store, 1)
    store.snapshot(["1"], submit=True)
    for attempt in range(3):
        store.run_once()
        state = store.snapshot(["1"]).items["1"]
        assert state.status == ("error" if attempt == 2 else "pending")
        with store._connection(write=True) as db:
            db.execute("UPDATE jobs SET retry_at=0")
    assert not ReviewQueue().run_once()
    assert len(batch_provider[0]) == 4
    batch_provider[2].clear()
    store.snapshot(["1"], submit=True)
    store.run_once()
    assert store.snapshot(["1"]).items["1"].status == "done"


def test_five_evidence_references_keep_a_bounded_limit():
    from app.free_review import GroundedClaim
    from pydantic import ValidationError
    claim = GroundedClaim(claim_index=0, verdict="supported", evidence_basis="direct_support", explanation="Evidence.",
                          evidence_ids=["S1P1", "S2P1", "S3P1", "S4P1", "S5P1"])
    assert len(claim.evidence_ids) == 5
    with pytest.raises(ValidationError):
        GroundedClaim(**{**claim.model_dump(), "evidence_ids": ["S1P1"] * 6})


def test_timed_out_group_retries_individually(batch_provider, monkeypatch):
    original = review_queue.batch_review
    groups = []
    def review_group(bodies, complete, progress):
        groups.append(len(bodies))
        if len(groups) == 1:
            for key in bodies:
                complete(key, ServiceError("agent_timeout"))
        else:
            original(bodies, complete, progress)
    monkeypatch.setattr(review_queue, "batch_review", review_group)
    store = ReviewQueue()
    observed(store, 2)
    store.snapshot(["1", "2"], submit=True)
    store.run_once()
    with store._connection(write=True) as db:
        db.execute("UPDATE jobs SET retry_at=0")
    store.run_once()
    store.run_once()
    assert groups == [2, 1, 1]
    assert all(v.status == "done" for v in store.snapshot(["1", "2"]).items.values())


def test_final_attempt_can_use_configured_free_google(batch_provider, monkeypatch):
    monkeypatch.setenv("REVIEW_GEMINI_API_KEY", "offline-google")
    batch_provider[2]["primary_down"] = True
    store = ReviewQueue()
    observed(store, 1)
    store.snapshot(["1"], submit=True)
    for _ in range(2):
        store.run_once()
        assert store.snapshot(["1"]).items["1"].phase == "retrying"
        with store._connection(write=True) as db:
            db.execute("UPDATE jobs SET retry_at=0")
            db.execute("UPDATE review_cooldown SET until=0")
    store.run_once()
    state = store.snapshot(["1"]).items["1"]
    assert state.status == "done" and state.result.fact_check.provider == "gemini_free"
    assert state.result.fact_check.model == "gemini-3.5-flash-lite"
    assert len(batch_provider[0]) == 4
    with store._connection() as db:
        assert db.execute("SELECT attempts FROM review_queue").fetchone()[0] == 3
