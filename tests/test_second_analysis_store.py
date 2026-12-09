from concurrent.futures import ThreadPoolExecutor
from threading import Event

import pytest
from fastapi.testclient import TestClient

from app.errors import ServiceError
from app.main import create_app
from app.review_registry import ReviewRegistry
from app.reviewer_learning import with_reviewer_checks
from app.second_analysis import SecondAnalysis, SecondFinding, ReviewerCheck
from app.second_analysis_rules import LESSON_CATALOG
from app.second_analysis_store import analysis_state, install, run_once
from test_openai_review_fallback import openai_requests
from test_rankings import item, save
from test_review_batch import batch_provider


def supported(body, review):
    key = "claim_coverage"
    finding = SecondFinding(section="review_gaps", topic=key, status="supported", attribution="review",
                            title="A qualification was lost", explanation="The summary drops the speaker's qualification.",
                            alternative_reading="The archived review might be addressing only the second clause.",
                            evidence=[dict(origin="post", quote=body.text), dict(origin="reviewed_claim",
                            quote="The review covers only the headline.", claim_index=0)], lesson_ids=[key])
    return SecondAnalysis(checked_at="2026-12-09T14:00:00Z", findings=[finding], lesson_ids=[key],
                          reviewer_checks=[ReviewerCheck(id=key, instruction=LESSON_CATALOG[key])])


def test_read_only_legacy_then_deduplicated_work_and_persistent_learning():
    store = ReviewRegistry()
    post = item(111)
    save(store, post, score=65)
    before = store.lookup(store.saved_input("111"))[1]
    assert analysis_state("111", store=store).status == "available"
    assert with_reviewer_checks("review") == "review"
    with ThreadPoolExecutor(4) as pool:
        states = list(pool.map(lambda _: analysis_state("111", store=store, submit=True), range(4)))
    assert all(s.status == "processing" for s in states)
    began, finish = Event(), Event()
    def slow(body, review):
        began.set()
        assert finish.wait(10)
        return supported(body, review)
    with ThreadPoolExecutor(1) as pool:
        future = pool.submit(run_once, store, reviewer=slow)
        assert began.wait(10)
        assert not run_once(store, reviewer=lambda *args: pytest.fail("Duplicate call"))
        assert analysis_state("111", store=store, submit=True).status == "processing"
        finish.set()
        assert future.result()
    reopened = ReviewRegistry(store.path)
    state = analysis_state("111", store=reopened, submit=True)
    assert state.status == "ready" and state.applied_checks == ["claim_coverage"]
    assert state.report == analysis_state("111", store=store).report
    assert not run_once(store)
    assert LESSON_CATALOG["claim_coverage"] in with_reviewer_checks("review")
    assert "qualification was lost" not in with_reviewer_checks("review")
    assert store.lookup(store.saved_input("111"))[1] == before


def test_new_publication_enrolls_and_changed_revision_cannot_teach():
    store = ReviewRegistry()
    install(store)
    original = save(store, item(21), score=70)
    assert analysis_state("21", store=store).status == "processing"
    def replace(body, review):
        with store._connection(write=True) as db:
            db.execute("""INSERT INTO results SELECT 'new-result',kind,
                json_set(payload,'$.summary','The corrected first review.'),generation,completed_at,schema_version
                FROM results WHERE key='fixture:21'""")
            db.execute("UPDATE item_reviews SET result_key='new-result' WHERE item_id='21'")
        return supported(body, review)
    assert run_once(store, reviewer=replace)
    assert "Checks" not in with_reviewer_checks("review")
    assert analysis_state("21", store=store).status == "processing"
    assert run_once(store, reviewer=lambda body,review: SecondAnalysis(checked_at="today", findings=[]))
    assert analysis_state("21", store=store).report.findings == []
    store.observe([original.model_copy(update={"text":"Edit removed the claim."})])
    with pytest.raises(ServiceError, match="Post not found"):
        analysis_state("21", submit=True, store=store)


def test_failed_work_does_not_teach_and_can_retry():
    store = ReviewRegistry()
    install(store)
    save(store, item(31), score=65)
    def fail(*_):
        raise ServiceError("agent_invalid_response")
    for _ in range(3):
        assert run_once(store, reviewer=fail)
        s = analysis_state("31", store=store, submit=True)
        assert s.status == "available" and s.error_code == "agent_invalid_response" and s.retry_after_seconds > 0
        assert not run_once(store, reviewer=fail)
        with store._connection(write=True) as db:
            db.execute("UPDATE second_analysis_jobs SET ready_at=0")
    assert not run_once(store, reviewer=fail)
    assert with_reviewer_checks("review") == "review"
    assert analysis_state("31", store=store, submit=True).status == "processing"
    assert run_once(store, reviewer=supported)
    assert analysis_state("31", store=store).status == "ready"


def test_routes_enforce_published_parent_and_poll_without_model_calls():
    store = ReviewRegistry()
    parent = item(41)
    save(store, parent, score=80)
    save(store, item(42, "reader", text="A harmful reply about the hearing."), parent, score=80)
    save(store, item(43, "reader", text="Thank you sir"), parent, score=80)
    save(store, item(44, "someone_else"), score=95)
    client = TestClient(create_app())
    origin = "/editorial/posts/"
    for suffix in ("41/comments/41", "41/comments/43", "49/comments/42", "44", "49"):
        for method in (client.get, client.post):
            assert method(origin + suffix + "/second-analysis").status_code == 404
    for suffix in ("41", "41/comments/42"):
        path = origin + suffix + "/second-analysis"
        initial = client.get(path)
        assert initial.status_code == 200 and initial.json()["status"] == "available"
        new = client.post(path)
        assert new.status_code == 202 and new.headers["cache-control"] == "no-store"
        assert client.get(path).json()["status"] == "processing"
        assert run_once(store, reviewer=lambda *_: SecondAnalysis(checked_at="today", findings=[]))
        ready = client.post(path)
        assert ready.status_code == 200 and ready.json()["report"]["findings"] == []


def test_unpublished_autoscheduled_rows_do_not_spend_provider_calls():
    store = ReviewRegistry()
    install(store)
    save(store, item(91, "outside_the_feed"), score=90)
    assert run_once(store, reviewer=lambda *_: pytest.fail("Unpublished item reached model"))
    assert not run_once(store)


def test_learned_check_reaches_both_mercury_batch_stages(batch_provider):
    from app.review_queue import ReviewQueue
    from test_review_batch import observed
    calls, _, _ = batch_provider
    store = ReviewQueue()
    previous = item(711)
    save(store, previous, score=65)
    analysis_state(previous.id, submit=True, store=store)
    assert run_once(store, reviewer=supported)
    batch = observed(store, 2)
    store.snapshot([b.item_id for b in batch], submit=True)
    assert store.run_once()
    assert len(calls) == 2
    for request in calls:
        prompt = request["messages"][0]["content"]
        assert prompt.count(LESSON_CATALOG["claim_coverage"]) == 1


def test_learned_check_reaches_openai_fallback_once(openai_requests):
    from app.review import fact_review
    from app.review_quota import ReviewQuota
    from app.settings import get_review_settings
    from test_openai_review_fallback import observe
    calls, _ = openai_requests
    store = ReviewRegistry()
    save(store, item(711), score=65)
    analysis_state("711", submit=True, store=store)
    assert run_once(store, reviewer=supported)
    ReviewQuota(get_review_settings()).block(60)
    assert fact_review(observe(store)).provider == "openai_fallback"
    assert len(calls) == 2
    assert all(row["instructions"].count(LESSON_CATALOG["claim_coverage"]) == 1 for row in calls)


def test_capacity_wait_survives_restart_and_reuses_completed_work(monkeypatch):
    from app import second_analysis as critic
    from app.review_quota import QuotaError
    store = ReviewRegistry()
    install(store)
    save(store, item(71), score=88)
    calls = []
    monkeypatch.setattr(critic, "_ask", lambda _: calls.append("read") or critic._Reading(findings=[]))
    def verify(payload, findings):
        calls.append("verify")
        if calls.count("verify") <= 4:
            raise QuotaError("review_openai_rate_limited", 2)
        return findings
    monkeypatch.setattr(critic, "_verified_findings", verify)
    for _ in range(4):
        reopened = ReviewRegistry(store.path)
        assert run_once(reopened)
        waiting = analysis_state("71", store=reopened)
        assert waiting.status == "processing" and waiting.error_code is None and waiting.report is None
        with store._connection(write=True) as db:
            progress = db.execute("SELECT attempts,checkpoint FROM second_analysis_jobs WHERE item_id='71'").fetchone()
            assert progress["attempts"] == 0 and progress["checkpoint"]
            db.execute("UPDATE second_analysis_jobs SET ready_at=0")
    assert run_once(store) and analysis_state("71", store=store).status == "ready"
    assert calls.count("read") == 1 and calls.count("verify") == 5


def test_reader_gets_a_slot_in_a_busy_shared_quota_without_raising_it(monkeypatch):
    from app.review_quota import ReviewQuota, QuotaError, second_reader_capacity
    from app.settings import get_card_reviewer
    monkeypatch.setenv("REVIEW_OPENAI_RPM", "3")
    store = ReviewRegistry()
    install(store)
    quota = ReviewQuota(get_card_reviewer())
    save(store, item(88), score=85)
    analysis_state("88", submit=True, store=store)
    quota.reserve()
    quota.reserve()
    with pytest.raises(QuotaError):
        quota.reserve()
    with second_reader_capacity():
        quota.reserve()
        with pytest.raises(QuotaError):
            quota.reserve()
