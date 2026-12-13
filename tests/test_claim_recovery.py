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


def test_completed_recovery_persists_the_updated_editorial_grade(saved):
    from app.claim_recovery_run import Ledger, run_cohort
    from app.review import saved_review
    store, body, key, generation, fact = saved
    ledger = Ledger(store.path.parent / 'claim-recovery')
    cards = [(body, key, generation, fact, [0])]
    ledger.sync(cards, recovery.claim_identity)
    initial = saved_review(body.item_id, store=store).harm_composition
    assert initial.graded_at is None and initial.claim_risks[0].editorial_label == 'unsupported'
    run_cohort(ledger, store, cards, recovery.claim_identity,
               lambda *args, **kwargs: {0: 'insufficient_record'}, None, None)
    grade = saved_review(body.item_id, store=store).harm_composition
    assert grade.graded_at is not None and grade.claim_risks[0].editorial_label == 'lie'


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


def test_legacy_audit_hydrates_into_real_editor_and_publishes(monkeypatch, saved):
    """A fetched old record is audited, offered to Sol, and CAS-published."""
    from types import SimpleNamespace
    store, body, _, _, fact = saved
    legacy = fact.model_copy(update={'evidence_audit': []})
    key = 'fixture:legacy-audit:975'
    assert seed_historical_result(store, store.claim_many([key])[key], legacy, 'sourced-review')
    store.remember(body, key, refresh=True)
    generation = store.lookup(body)[1].generation
    proposal = repaired(legacy)
    old_document = EvidenceDocument(url=SOURCE, title='Actual historical record',
        text=OLD_PASSAGE + '\n\nA separate paragraph offers the editor additional context.',
        retrieved_at='2026-12-06T09:00:00Z')
    session = SimpleNamespace(docs=[old_document], store=store)
    monkeypatch.setattr(recovery, '_research', lambda *args: recovery.Assessed(
        draft=proposal, outcomes={0: 'disputed'}, materials={0: [URL]}))
    seen = []
    class Editor:
        def ask(self, payload, images):
            seen.append(payload)
            assert payload['claim_research_amendment']['original_target_findings'][0]['verdict'] == 'unverifiable'
            assert any(p['url'] == SOURCE and 'additional context' in p['text']
                       for p in payload['source_passages'].values())
            return card_review.EditorialDecision(action='approve', queries=[], checked_limits=[], summary=None,
                explanation=None, claims=None, content_harm=None, rhetorical_postures=None, screenshot_transcripts=None)
    result = recovery.process_card(store, session, Editor(), body, key, generation, legacy, (0,))
    assert result[0] == 'disputed' and seen
    published = store.lookup(body)[1].value
    assert published.claims[0].verdict == 'disputed'
    assert any(a.url == SOURCE and a.content_sha256 == hashlib.sha256(old_document.text.encode()).hexdigest()
               for a in published.evidence_audit)
    assert published.final_review.draft_hash != card_review.content_hash(proposal)
    assert card_review.valid_final_review(body, published)


def test_legacy_catalog_preserves_raw_quotes_across_editor_search(saved):
    store, body, _, _, draft = saved
    raw = 'The bridge is located in the city according to city records.\n\nA new\nline  preserves exact source spacing.'
    doc1 = EvidenceDocument(url=URL, title='First', text=raw, retrieved_at='2026-12-06')
    doc2 = EvidenceDocument(url='https://records.example.org/second', title='Second',
        text='An additional official source provides relevant contextual details.', retrieved_at='2026-12-06')
    asked = []
    def decision(action, queries):
        return card_review.EditorialDecision(action=action, queries=queries, checked_limits=[], summary=None,
            explanation=None, claims=None, content_harm=None, rhetorical_postures=None, screenshot_transcripts=None)
    def ask(payload, images):
        asked.append(dict(payload['source_passages']))
        if len(asked) == 1:
            initial = [p['text'] for p in asked[0].values() if p['url'] == URL]
            assert initial and all(x in raw and len(x) <= 350 for x in initial)
            return decision('research', ['Find another city record'])
        assert all(k in asked[1] and asked[1][k] == v for k, v in asked[0].items())
        assert any(p['url'] == doc2.url for p in asked[1].values())
        return decision('approve', [])
    result = card_review._inspect(body, draft, store, ask=ask, load_images=lambda _: [],
                                  research=lambda _: EvidenceBundle(documents=[doc2]), initial_documents=[doc1])
    assert card_review.valid_final_review(body, result)


def test_guard_ignores_only_prior_orphan_and_rejects_new_orphan_or_reorder(saved):
    _, body, _, _, fact = saved
    orphan = EvidenceQuote(claim_index=0, source_url=SOURCE, quote='A pre-existing misplaced passage.')
    prior = fact.model_copy(update={'evidence_quotes': [*fact.evidence_quotes, orphan]})
    clean = fact.model_copy(deep=True)
    assert recovery.allow_research_revision(body, prior, receipt(body, clean, clean), {0})
    contaminated = clean.model_copy(update={'evidence_quotes': [*clean.evidence_quotes, orphan]})
    assert not recovery.allow_research_revision(body, prior, receipt(body, contaminated, contaminated), {0})
    reordered = clean.model_copy(update={'claims': list(reversed(clean.claims))})
    assert not recovery.allow_research_revision(body, prior, receipt(body, reordered, reordered), {0})


@pytest.mark.parametrize('rejected_outcome', ['supported', 'private_intent'])
def test_sol_rejects_one_amendment_without_blocking_accepted_sibling(monkeypatch, saved, rejected_outcome):
    from types import SimpleNamespace
    store, original_body, _, _, fact = saved
    body = original_body.model_copy(update={'text': original_body.text + ' The station opened in 2012.'})
    store.observe([body])
    prior_data = fact.model_dump()
    prior_data['claims'].append({'claim': 'The station opened in 2012.', 'verdict': 'unverifiable',
                                 'explanation': 'The station year remains unverified.', 'source_urls': []})
    prior_data['claim_research'].append(ClaimResearch(claim_index=2, status='inconclusive',
        query='Station opening records', sources_reviewed=1).model_dump())
    prior = FactReview.model_validate(prior_data)
    key = 'fixture:partial-rejection:975'
    assert seed_historical_result(store, store.claim_many([key])[key], prior, 'sourced-review')
    store.remember(body, key, refresh=True)
    generation = store.lookup(body)[1].generation
    draft = repaired(prior).model_dump()
    if rejected_outcome == 'supported':
        draft['claims'][2].update(verdict='supported', explanation='An asserted result.', source_urls=[URL])
        draft['evidence_quotes'].append(EvidenceQuote(claim_index=2, source_url=URL, quote=PASSAGE).model_dump())
        draft['claim_research'][1].update(status='concluded')
    else:
        draft['claims'][2].update(explanation='A claim about private intent remains unresolved.')
    proposal = FactReview.model_validate(draft)
    monkeypatch.setattr(recovery, '_research', lambda *args: recovery.Assessed(
        draft=proposal, outcomes={0: 'disputed', 2: rejected_outcome}, materials={0: [URL]}))
    session = SimpleNamespace(docs=[], store=store)
    original = prior.claims[2]
    calls = []
    class Editor:
        def ask(self, payload, images):
            calls.append(payload)
            revision = card_review.ClaimRevision(assertion=original.claim, excerpt=original.claim,
                evidence_from='text', verdict=original.verdict, explanation=original.explanation, passage_ids=[])
            return card_review.EditorialDecision(action='revise', queries=[], checked_limits=[], summary=None,
                explanation=None, claims=[card_review.ClaimSlot(original_index=0, revision=None),
                card_review.ClaimSlot(original_index=1, revision=None),
                card_review.ClaimSlot(original_index=2, revision=revision)], content_harm=None,
                rhetorical_postures=None, screenshot_transcripts=None)
    result = recovery.process_card(store, session, Editor(), body, key, generation, prior, (0, 2))
    assert result == {0: 'disputed', 2: 'insufficient_record'} and len(calls) == 1
    published = store.lookup(body)[1].value
    assert published.claims[0].verdict == 'disputed' and published.claims[2] == prior.claims[2]
    assert next(n for n in published.claim_research if n.claim_index == 2) == prior.claim_research[1]
    assert published.pending_research() == {} and card_review.valid_final_review(body, published)


def test_non_exact_restore_does_not_copy_prior_note(saved):
    store, body, _, _, prior = saved
    proposal = repaired(prior)
    prior_claim = prior.claims[0]
    revision = card_review.ClaimRevision(assertion=prior_claim.claim, excerpt=prior_claim.claim,
        evidence_from='text', verdict='unverifiable', explanation='A changed limit.', passage_ids=[])
    decision = card_review.EditorialDecision(action='revise', queries=[], checked_limits=[], summary=None,
        explanation=None, claims=[card_review.ClaimSlot(original_index=0, revision=revision),
        card_review.ClaimSlot(original_index=1, revision=None)], content_harm=None,
        rhetorical_postures=None, screenshot_transcripts=None)
    updated, _ = card_review._apply(body, proposal, decision, card_review._catalog(proposal, [], []), prior)
    assert updated.pending_research() == {0: prior_claim.claim}
    assert all(note.claim_index != 0 for note in updated.claim_research)


def test_new_conclusive_evidence_supersedes_inconclusive_source_and_preserves_history(monkeypatch, saved):
    from types import SimpleNamespace
    store, body, _, _, fact = saved
    old_url = 'https://records.example.org/old-inconclusive'
    old_quote = 'The historic source did not determine when the bridge opened.'
    data = fact.model_dump()
    data['claims'][0]['source_urls'] = [old_url]
    data['sources'].append(Source(url=old_url, title='Earlier inconclusive record').model_dump())
    data['evidence_quotes'].append(EvidenceQuote(claim_index=0, source_url=old_url, quote=old_quote).model_dump())
    data['evidence_audit'].append(EvidenceAudit(url=old_url, retrieved_at='2026-11-26', kind='page',
        content_sha256=hashlib.sha256(old_quote.encode()).hexdigest()).model_dump())
    prior = FactReview.model_validate(data)
    key = 'fixture:replace-inconclusive:975'
    assert seed_historical_result(store, store.claim_many([key])[key], prior, 'sourced-review')
    store.remember(body, key, refresh=True)
    generation = store.lookup(body)[1].generation
    data = repaired(prior).model_dump()
    data['evidence_quotes'] = [q for q in data['evidence_quotes'] if q['source_url'] != old_url]
    data['evidence_audit'] = [a for a in data['evidence_audit'] if a['url'] != old_url]
    data['sources'] = [s for s in data['sources'] if s['url'] != old_url]
    proposal = FactReview.model_validate(data)
    monkeypatch.setattr(recovery, '_research', lambda *args: recovery.Assessed(
        draft=proposal, outcomes={0: 'disputed'}, materials={0: [URL]}))
    class Editor:
        def ask(self, payload, images):
            return card_review.EditorialDecision(action='approve', queries=[], checked_limits=[], summary=None,
                explanation=None, claims=None, content_harm=None, rhetorical_postures=None, screenshot_transcripts=None)
    result = recovery.process_card(store, SimpleNamespace(docs=[], store=store), Editor(),
                                   body, key, generation, prior, (0,))
    assert result[0] == 'disputed'
    published = store.lookup(body)[1].value
    assert published.claims[0].source_urls == [URL] and all(s.url != old_url for s in published.sources)
    assert published.claims[1] == prior.claims[1] and recovery._source_refs(published, 1) == recovery._source_refs(prior, 1)
    historical = [FactReview.model_validate_json(row['payload']) for row in history(store) if row['result_key'] == key]
    assert any(old_url in x.claims[0].source_urls and recovery._source_refs(x, 0) == recovery._source_refs(prior, 0) for x in historical)


def test_shared_citation_survives_target_replacement_and_keeps_hash(saved):
    _, body, _, _, fact = saved
    data = fact.model_dump()
    data['claims'][0]['source_urls'] = [SOURCE]
    data['evidence_quotes'].append(EvidenceQuote(claim_index=0, source_url=SOURCE,
        quote='The old source did not settle the date.').model_dump())
    prior = FactReview.model_validate(data)
    data = repaired(prior).model_dump()
    data['evidence_quotes'] = [q for q in data['evidence_quotes'] if not (q['claim_index'] == 0 and q['source_url'] == SOURCE)]
    proposal = FactReview.model_validate(data)
    assert recovery.allow_research_revision(body, prior, receipt(body, proposal, proposal), {0})
    altered = proposal.model_copy(update={'evidence_audit': [a.model_copy(update={'content_sha256': 'f' * 64})
              if a.url == SOURCE else a for a in proposal.evidence_audit]})
    assert not recovery.allow_research_revision(body, prior, receipt(body, altered, altered), {0})
    incomplete = prior.model_copy(deep=True)
    incomplete.claims[0] = incomplete.claims[0].model_copy(update={'source_urls': []})
    incomplete.evidence_quotes = [q for q in incomplete.evidence_quotes if q.claim_index != 0]
    assert not recovery.allow_research_revision(body, prior, receipt(body, incomplete, incomplete), {0})
