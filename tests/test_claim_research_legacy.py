"""Offline legacy citation hydration; URLs mirror the observed six-link failure."""
import hashlib
from types import SimpleNamespace

from app.claim_research_legacy import prepare_editor_evidence
from app.evidence import EvidenceDocument
from app.errors import ServiceError
from app.review_models import EvidenceAudit, EvidenceQuote, FactReview, Source
from test_reader import detailed_harm

URLS = [
    'https://ballotpedia.org/Jim_O%27Neill',
    'https://www.bpr.org/2026-11-24/trump-nominates-forsyth-district-attorney-jim-oneill-to-federal-judgeship',
    'https://www.budd.senate.gov/2026/11/25/budd-tillis-applaud-nomination-of-jim-oneill-to-serve-as-u-s-district-judge-for-the-middle-district-of-north-carolina/',
    'https://www.jimoneill4nc.com/experience-biography',
    'https://www.publicnow.com/view/CE2CE248CFFF2E03EB7931D572909483D1FFCCB9',
    'https://www.wxii12.com/article/forsyth-county-district-attorney-jim-o-neill-to-run-for-nc-attorney-general/2061150',
]


def doc(url, text='This is a synthetic document excerpt for the offline test.'):
    return EvidenceDocument(url=url, title='Offline test', text=text, retrieved_at='2026-12-06T00:00:00Z')


def old_review():
    return FactReview(summary='Fixture', verdict='supported', explanation='A saved historical review.',
        claims=[{'claim': 'Claim one', 'verdict': 'supported', 'explanation': 'Historical assessment.', 'source_urls': URLS[:3]},
                {'claim': 'Claim two', 'verdict': 'supported', 'explanation': 'Historical assessment.', 'source_urls': URLS[3:]},
                {'claim': 'Claim three', 'verdict': 'unverifiable', 'explanation': 'Unknown.', 'source_urls': []}],
        sources=[Source(url=u, title='Historical source') for u in URLS], content_harm=detailed_harm(score=0),
        model='fixture', checked_at='2026-11-26', verification_method='web_sources', sources_checked=True,
        images_included=0, latency_ms=1,
        evidence_quotes=[EvidenceQuote(claim_index=0, source_url=URLS[0], quote='The old bound quotation appears here.'),
                         EvidenceQuote(claim_index=2, source_url=URLS[1], quote='This quote belongs to another claim.')])


def test_six_legacy_links_only_real_compatible_audits_and_no_invented_quotes():
    old = old_review()
    before = old.model_dump()
    usable = [doc(URLS[0], 'The old bound quotation appears here. Context from the real cached test document.'),
              doc(URLS[1]), doc(URLS[3])]
    candidate, docs, info = prepare_editor_evidence(None, old, SimpleNamespace(docs=usable), max_fetches=0)
    assert old.model_dump() == before
    assert len(candidate.evidence_quotes) == 1 and candidate.evidence_quotes[0] == old.evidence_quotes[0]
    assert info['orphan_quotes_removed'] == 1
    assert set(info['added_audits']) == {URLS[0], URLS[1], URLS[3]}
    assert set(info['unavailable_urls']) == {URLS[2], URLS[4], URLS[5]}
    assert len(info['missing_claim_quotes']) == 5
    assert candidate.claims == old.claims and candidate.sources == old.sources
    assert docs == usable
    assert candidate.evidence_audit[0].content_sha256 == hashlib.sha256(usable[0].text.encode()).hexdigest()


def test_quote_mismatch_and_existing_audit_are_never_rewritten():
    old = old_review()
    original_hash = '1' * 64
    existing = EvidenceAudit(url=URLS[1], retrieved_at='2026-11-01', content_sha256=original_hash, kind='page')
    old = old.model_copy(update={'evidence_audit': [existing]})
    fake_match = doc(URLS[0], 'This is a different document with no matching old quotation.')
    wrong_hash = doc(URLS[1])
    updated, docs, info = prepare_editor_evidence(None, old, SimpleNamespace(docs=[fake_match, wrong_hash]), max_fetches=0)
    assert docs == []
    assert set(info['incompatible_urls']) == {URLS[0], URLS[1]}
    assert updated.evidence_audit == [existing]
    assert updated.evidence_quotes[0] == old.evidence_quotes[0]


def test_fetch_is_bounded_exact_url_and_not_used_by_default(monkeypatch):
    old = old_review()
    calls = []
    def fake_fetch(url, title, queries):
        calls.append(url)
        if url == URLS[0]:
            return doc(url, 'The old bound quotation appears here. This is a retrieved fixture.')
        raise ServiceError('evidence_unavailable')
    monkeypatch.setattr('app.claim_research_legacy.fetch_document', fake_fetch)
    prepare_editor_evidence(None, old, None, max_fetches=0)
    assert calls == []
    updated, docs, info = prepare_editor_evidence(None, old, None, max_fetches=2)
    assert set(calls) == set(URLS[:2]) and [d.url for d in docs] == [URLS[0]]
    assert info['added_audits'] == [URLS[0]] and len(updated.evidence_audit) == 1


def test_structured_factcheck_summary_is_not_a_fetched_page():
    old = old_review()
    summary = doc(URLS[0], 'The old bound quotation appears here. Structured search result.')
    summary.kind = 'human_fact_check'
    candidate, docs, info = prepare_editor_evidence(None, old, SimpleNamespace(docs=[summary]), max_fetches=0)
    assert not docs and URLS[0] in info['unavailable_urls']
    assert not candidate.evidence_audit


def test_fetch_all_missing_cache_success_and_skip_sound_citation(tmp_path, monkeypatch):
    from app.cache import ResultCache
    old = old_review()
    text = 'The old bound quotation appears here. This is an unaltered fixture source excerpt.'
    audit = EvidenceAudit(url=URLS[0], retrieved_at='2026-11-01', content_sha256=hashlib.sha256(text.encode()).hexdigest(), kind='page')
    old = old.model_copy(update={'evidence_audit': [audit]})
    calls = []
    def fake_fetch(url, title, queries):
        calls.append(url)
        if url == URLS[1]:
            raise ServiceError('evidence_unavailable')
        return doc(url, 'A synthetic page source with information for the independent editor.')
    monkeypatch.setattr('app.claim_research_legacy.fetch_document', fake_fetch)
    store = ResultCache(tmp_path / 'results.sqlite3', lease_seconds=90)
    session = SimpleNamespace(docs=[], store=store)
    updated, docs, info = prepare_editor_evidence(None, old, session)
    assert set(calls) == set(URLS[1:]) and URLS[0] not in calls
    assert {d.url for d in docs} == set(URLS[2:])
    assert len(info['added_audits']) == 4 and URLS[1] in info['fetch_failures']
    first_calls = list(calls)
    updated2, docs2, info2 = prepare_editor_evidence(None, old, session)
    assert {d.url for d in docs2} == set(URLS[2:])
    assert calls == first_calls  # Successful stages survive; failure is on cooldown.
    assert updated.evidence_audit == updated2.evidence_audit


def test_missing_source_title_comes_only_from_actual_retrieved_document(monkeypatch):
    old = old_review()
    old = old.model_copy(update={'sources': [s for s in old.sources if s.url != URLS[4]]})
    def fake_fetch(url, title, queries):
        if url == URLS[4]:
            return doc(url).model_copy(update={'title': 'Actual retrieved page title'})
        raise ServiceError('evidence_unavailable')
    monkeypatch.setattr('app.claim_research_legacy.fetch_document', fake_fetch)
    candidate, _, info = prepare_editor_evidence(None, old, None)
    assert URLS[4] in info['added_sources'] and not info['unresolved_sources']
    assert next(s.title for s in candidate.sources if s.url == URLS[4]) == 'Actual retrieved page title'
    assert all(q == old.evidence_quotes[0] for q in candidate.evidence_quotes)


def test_cooldown_does_not_starve_links_after_first_eight(tmp_path, monkeypatch):
    from app.cache import ResultCache
    urls = [f'https://records.example.org/{i}' for i in range(10)]
    old = old_review().model_copy(update={
        'claims': [old_review().claims[0].model_copy(update={'source_urls': urls[:5]}),
                   old_review().claims[1].model_copy(update={'source_urls': urls[5:]})],
        'sources': [Source(url=u, title='Source') for u in urls],
        'evidence_quotes': [],
    })
    calls = []
    def failing(url, title, queries):
        calls.append(url)
        raise ServiceError('evidence_unavailable')
    monkeypatch.setattr('app.claim_research_legacy.fetch_document', failing)
    session = SimpleNamespace(docs=[], store=ResultCache(tmp_path / 'records.sqlite3'))
    prepare_editor_evidence(None, old, session)
    assert set(calls) == set(urls[:8])
    prepare_editor_evidence(None, old, session)
    assert set(calls) == set(urls) and len(calls) == 10
