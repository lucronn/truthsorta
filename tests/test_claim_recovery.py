"""Offline integration checks for saved claim recovery and publication."""
import hashlib

import pytest

from app import card_review, claim_recovery as recovery
from app.editorial import saved_editorial
from app.evidence import EvidenceBundle, EvidenceDocument
from app.errors import ServiceError
from app.review_models import ClaimResearch, EvidenceAudit, EvidenceQuote, FactReview, FinalCardReview, Source
from app.review_registry import ReviewRegistry, observed_input
from conftest import seed_historical_result
from test_rankings import item
from test_reader import SOURCE, detailed_harm, fact_content

URL = 'https://records.example.org/bridge'
PASSAGE = 'The city records state that the bridge opened in 2014.'
OLD_PASSAGE = 'The bridge is located in the city according to city records.'


@pytest.fixture
def saved():
    store = ReviewRegistry()
    post = item(975, text='The bridge opened in 2015. The bridge is in the city.')
    body = observed_input(post)
    store.observe([body], [post])
    claims = [
        {'claim': 'The bridge opened in 2015.', 'verdict': 'unverifiable', 'explanation': 'The year remains unverified.', 'source_urls': []},
        {'claim': 'The bridge is in the city.', 'verdict': 'supported', 'explanation': 'The location is supported.', 'source_urls': [SOURCE]},
    ]
    fact = FactReview(**fact_content(verdict='unverifiable', claims=claims, content_harm=detailed_harm(score=0)),
                      model='fixture', checked_at='2026-11-26T10:00:00Z', verification_method='web_sources',
                      sources_checked=True, images_included=0, latency_ms=1,
                      evidence_quotes=[EvidenceQuote(claim_index=1, source_url=SOURCE, quote=OLD_PASSAGE)],
                      evidence_audit=[EvidenceAudit(url=SOURCE, retrieved_at='2026-11-26', kind='page',
                                                    content_sha256=hashlib.sha256(OLD_PASSAGE.encode()).hexdigest())],
                      claim_research=[ClaimResearch(claim_index=0, status='inconclusive', query='Bridge opening records', sources_reviewed=1)])
    key = 'fixture:recovery:975'
    assert seed_historical_result(store, store.claim_many([key])[key], fact, 'sourced-review')
    store.remember(body, key)
    row = store.lookup(body)[1]
    return store, body, key, row.generation, row.value


def repaired(fact):
    data = fact.model_dump()
    data['claims'][0].update(verdict='disputed', explanation='The city gives the opening year as 2014.', source_urls=[URL])
    data['sources'].append(Source(url=URL, title='City record'))
    data['evidence_quotes'].append(EvidenceQuote(claim_index=0, source_url=URL, quote=PASSAGE))
    data['evidence_audit'].append(EvidenceAudit(url=URL, retrieved_at='2026-12-06', kind='page',
                                               content_sha256=hashlib.sha256(PASSAGE.encode()).hexdigest()))
    data['claim_research'][0].update(status='concluded', sources_reviewed=1)
    data.update(verdict='mixed', fact_check_status='checked', sources_checked=True, final_review=None)
    return FactReview.model_validate(data)


def receipt(body, original, result):
    result = result.model_copy(update={'final_review': None})
    stamp = FinalCardReview(model='gpt-6.2-sol', service_tier='fast', policy=card_review.POLICY,
                            item_id=body.item_id, checked_at='2026-12-06', outcome='approved', changed_fields=[],
                            subject_hash=card_review.subject_hash(body), draft_hash=card_review.content_hash(original),
                            result_hash=card_review.content_hash(result))
    return result.model_copy(update={'final_review': stamp})


def history(store):
    with store._connection() as db:
        return db.execute('SELECT result_key,generation,payload FROM review_history ORDER BY completed_at,result_key').fetchall()


def install_repair(monkeypatch, draft):
    document = EvidenceDocument(url=URL, title='City record', text=PASSAGE, retrieved_at='2026-12-06')
    monkeypatch.setattr(recovery, 'sources_for_claims', lambda *args, **kw: {0: EvidenceBundle(documents=[document])})
    monkeypatch.setattr(recovery, 'resolve_claims', lambda *args, **kw: (draft, {'statuses': {0: 'resolved'},
        'reasons': {}, 'errors': {}, 'resolved_claim_indices': [0]}))


def run(saved):
    store, body, key, generation, fact = saved
    return recovery.process_card(store, None, None, body, key, generation, fact, (0,))


def test_scan_and_identity_do_not_change_with_verdict(saved):
    store, body, key, generation, fact = saved
    candidates = recovery.scan_candidates(store, [body.item_id])
    assert any(row[1:3] == (key, generation) and 0 in row[4] for row in candidates)
    assert recovery.claim_identity(body, fact, 0) == recovery.claim_identity(body, repaired(fact), 0)
    assert recovery.claim_identity(body, fact, 0) != recovery.claim_identity(body, fact, 1)
    duplicate = fact.model_copy(update={'claims': [fact.claims[0], fact.claims[0]]})
    assert recovery.claim_identity(body, duplicate, 0) != recovery.claim_identity(body, duplicate, 1)


def test_no_document_neither_calls_model_nor_publishes(monkeypatch, saved):
    from app import claim_research_terra
    store, body, key, generation, fact = saved
    monkeypatch.setattr(recovery, 'sources_for_claims', lambda *args, **kw: {0: EvidenceBundle()})
    def forbidden(*args, **kwargs):
        pytest.fail('No-document candidates should not invoke a model or publication')
    monkeypatch.setattr(claim_research_terra, 'request_openai', forbidden)
    monkeypatch.setattr(recovery, 'finalize_card', forbidden)
    assert run(saved)[0] == 'no_documents'
    assert store.lookup(body)[1].value == fact and len(history(store)) == 1


@pytest.mark.parametrize('misbehavior', ['failed', 'settled', 'dropped', 'citation', 'receipt', 'old_audit_removed', 'old_audit_changed'])
def test_failed_or_dishonest_final_review_never_publishes(monkeypatch, saved, misbehavior):
    store, body, key, generation, fact = saved
    draft = repaired(fact)
    install_repair(monkeypatch, draft)
    def editor(*args, **kwargs):
        if misbehavior == 'failed':
            raise ServiceError('agent_failed')
        result = draft.model_copy(deep=True)
        if misbehavior == 'settled':
            result.claims[1] = result.claims[1].model_copy(update={'verdict': 'disputed'})
        if misbehavior == 'dropped':
            result.claims = result.claims[1:]
        if misbehavior == 'citation':
            result.claims[0] = result.claims[0].model_copy(update={'source_urls': []})
        if misbehavior == 'old_audit_removed':
            result.evidence_audit = [a for a in result.evidence_audit if a.url != SOURCE]
        if misbehavior == 'old_audit_changed':
            result.evidence_audit = [a.model_copy(update={'content_sha256': 'c' * 64}) if a.url == SOURCE else a
                                     for a in result.evidence_audit]
        if misbehavior == 'receipt':
            return result
        return receipt(body, draft, result)
    monkeypatch.setattr(recovery, 'finalize_card', editor)
    if misbehavior == 'failed':
        with pytest.raises(ServiceError):
            run(saved)
    else:
        result = run(saved)
        assert result[0] in {'retry', 'superseded'}
    assert store.lookup(body)[1].value == fact and len(history(store)) == 1


def test_stale_base_never_replaces_newer_card(monkeypatch, saved):
    store, body, key, generation, fact = saved
    draft = repaired(fact)
    install_repair(monkeypatch, draft)
    monkeypatch.setattr(recovery, 'finalize_card', lambda *args, **kw: receipt(body, draft, draft))
    store.observe([body.model_copy(update={'text': body.text + ' Changed.'})])
    result = run(saved)
    assert result[0] in {'superseded', 'retry'}
    assert len(history(store)) == 1


def test_grounded_repair_updates_public_stats_and_keeps_history(monkeypatch, saved):
    store, body, key, generation, fact = saved
    prior = saved_editorial(store).archive_stats.claim_verdicts
    draft = repaired(fact)
    install_repair(monkeypatch, draft)
    seen = []
    def editor(subject, candidate, *args, **kwargs):
        seen.append(candidate)
        return receipt(subject, candidate, candidate)
    monkeypatch.setattr(recovery, 'finalize_card', editor)
    result = run(saved)
    assert result[0] == 'disputed' and len(seen) == 1
    new_key, stored = store.lookup(body)
    assert new_key != key and stored.value.claims[0].verdict == 'disputed'
    assert stored.value.claims[1] == fact.claims[1] and card_review.valid_final_review(body, stored.value)
    assert stored.value.final_review.draft_hash == card_review.content_hash(draft)
    assert store.observed(body.item_id).item_id == body.item_id
    current = saved_editorial(store).archive_stats.claim_verdicts
    assert current['disputed'] == prior['disputed'] + 1 and current['unverifiable'] == prior['unverifiable'] - 1
    rows = history(store)
    assert len(rows) == 2 and rows[0]['payload'] != rows[1]['payload']


def test_failed_source_discovery_keeps_claim_eligible(monkeypatch, saved):
    store, body, key, generation, fact = saved

    def unavailable(store, body, fact, indexes, *, archive_only=False, diagnostics, **kwargs):
        if not archive_only:
            diagnostics[0] = {"searches": [{"source": "failed", "outcome": "blocked",
                                            "error_code": "review_openai_rate_limited", "retry_after": 72}]}
        return {0: EvidenceBundle()}

    monkeypatch.setattr(recovery, "sources_for_claims", unavailable)
    outcome = run(saved)
    assert outcome == {0: "retry"}
    assert outcome.error_code == "review_openai_rate_limited" and outcome.retry_after == 72
    assert store.lookup(body)[1].value == fact and len(history(store)) == 1


def test_editor_repairs_amendment_before_caching(saved):
    from app.card_review_batch import _EMPTY
    store, body, _, _, fact = saved
    draft = repaired(fact)
    calls = []

    def editor(payload, images):
        calls.append(payload.get("validation_feedback"))
        if len(calls) == 1:
            return card_review.EditorialDecision.model_validate({**_EMPTY, "action": "revise", "claims": [
                {"original_index": 0, "revision": None}]})
        return card_review.EditorialDecision.model_validate({**_EMPTY, "action": "approve"})

    options = dict(ask=editor, load_images=lambda _: [], amendment={"original_claim_indexes": [0]},
                   amendment_check=lambda result: recovery.allow_research_revision(body, fact, result, {0}))
    final = card_review.finalize_card(body, draft, store, **options)
    assert len(calls) == 2 and "original assertion" in calls[1]
    assert final.claims == draft.claims
    assert card_review.finalize_card(body, draft, store, **options) == final
    assert len(calls) == 2


def test_worker_waits_only_for_short_rate_cooldowns(monkeypatch):
    from app import openai_review_fallback as transport
    from app.review_quota import QuotaError
    delays = []
    monkeypatch.setattr(transport.time, "sleep", delays.append)

    class Quota:
        def __init__(self, code, duration):
            self.error = QuotaError(code, duration)

        def reserve(self):
            if self.error:
                exc, self.error = self.error, None
                raise exc

    transport._reserve_request(Quota("review_rate_limited", 2), True)
    assert delays == [2]
    for code, delay in [("review_quota_exhausted", 2), ("review_rate_limited", 600)]:
        with pytest.raises(QuotaError):
            transport._reserve_request(Quota(code, delay), True)
    assert delays == [2]


def test_partial_model_quota_keeps_archive_only_gaps_open(monkeypatch, saved):
    store, body, key, generation, fact = saved
    first = recovery.Assessed(draft=fact, outcomes={0: "insufficient_record", 1: "retry"},
                              error_code="review_openai_rate_limited", retry_after=15)
    monkeypatch.setattr(recovery, "_evaluate", lambda *args, **kwargs: first)
    monkeypatch.setattr(recovery, "sources_for_claims", lambda *args, **kwargs: {})
    reviewed = recovery._research(store, None, body, fact, (0, 1), "test")
    assert reviewed.outcomes == {0: "retry", 1: "retry"} and reviewed.retry_after == 15
