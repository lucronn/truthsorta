from types import SimpleNamespace

from app.cache import ResultCache
from app.claim_research_sources import SourceSession, sources_for_claims
from app.evidence import EvidenceBundle, EvidenceDocument


def doc(url, text):
    return EvidenceDocument(url=url, title='Official immigration report', text=text, retrieved_at='2025-01-01T00:00:00Z')


def test_saved_passages_are_indexed_and_snippets_ignored(tmp_path, monkeypatch):
    store = ResultCache(tmp_path / 'cache.db')
    key = 'seed'
    claim = store.claim_many([key])[key]
    a = doc('https://ice.gov/report', 'Immigration deportations fiscal 2024 annual report. ' * 4)
    b = doc('https://gao.gov/report', 'Immigration deportations fiscal 2024 oversight report. ' * 4)
    store.complete(claim, EvidenceBundle(documents=[a, b]), 'free-review-evidence')
    session = SourceSession(store)
    monkeypatch.setattr(session, 'discover', lambda *args: (_ for _ in ()).throw(AssertionError('unexpected search')))
    fact = SimpleNamespace(claims=[SimpleNamespace(claim='Immigration deportations fiscal 2024')], scope_tests=[])
    result = sources_for_claims(store, None, fact, [0], session=session)
    assert {d.url for d in result[0].documents} == {a.url, b.url}


def test_scoped_queries_separate_and_cached_across_sessions(tmp_path, monkeypatch):
    store = ResultCache(tmp_path / 'cache.db')
    calls = []
    def retrieve(queries, **kwargs):
        calls.append(queries[0])
        return EvidenceBundle(documents=[doc('https://example.gov/' + str(len(calls)), queries[0] * 10)])
    monkeypatch.setattr('app.claim_research_sources.retrieve', retrieve)
    scope = SimpleNamespace(claim_index=0, missing=['period'], baseline_query='immigration deportations official baseline', counter_query='immigration deportations oversight counter')
    fact = SimpleNamespace(claims=[SimpleNamespace(claim='Immigration deportations')], scope_tests=[scope])
    first = sources_for_claims(store, None, fact, [0], session=SourceSession(store))
    second = sources_for_claims(store, None, fact, [0], session=SourceSession(store))
    assert calls == [scope.baseline_query, scope.counter_query]
    assert len(first[0].documents) == 2
    assert len(second[0].documents) == 2


def test_search_results_require_fetched_relevant_pages(tmp_path, monkeypatch):
    store = ResultCache(tmp_path / 'cache.db')
    unrelated = doc('https://example.gov/no', 'Unrelated telescope weather stars astronomy. ' * 5)
    synthetic = EvidenceDocument(url='https://example.gov/synthetic', title='Immigration deportations', text='Immigration deportations ' * 10, kind='human_fact_check', retrieved_at='today')
    monkeypatch.setattr('app.claim_research_sources.retrieve', lambda *a, **k: EvidenceBundle(documents=[unrelated, synthetic]))
    fact = SimpleNamespace(claims=[SimpleNamespace(claim='Immigration deportations 2024')], scope_tests=[])
    result = sources_for_claims(store, None, fact, [0])
    assert result[0].documents == []


def test_legacy_context_and_comparison_routes(tmp_path, monkeypatch):
    store = ResultCache(tmp_path / 'cache.db')
    queries = []
    def retrieve(q, **kw):
        queries.extend(q)
        return EvidenceBundle()
    monkeypatch.setattr('app.claim_research_sources.retrieve', retrieve)
    body = SimpleNamespace(text='Rob Sand won the Iowa election in 2026. He will be the best governor ever.', context='')
    fact = SimpleNamespace(claims=[SimpleNamespace(claim='He will be the best governor ever')], scope_tests=[])
    diagnostics = {}
    sources_for_claims(store, body, fact, [0], diagnostics=diagnostics)
    assert len(queries) == 1
    assert 'Rob Sand' in queries[0] and 'Iowa' in queries[0] and '2026' in queries[0] and 'will' in queries[0]
    assert diagnostics[0]['searches'][0]['query'] == queries[0]
    fact.claims[0].claim = 'Iowa has the highest unemployment'
    sources_for_claims(store, body, fact, [0], diagnostics=diagnostics)
    assert [v['role'] for v in diagnostics[0]['searches']] == ['baseline', 'counter']


def test_self_source_and_forced_discovery(tmp_path, monkeypatch):
    store = ResultCache(tmp_path / 'cache.db')
    post = doc('https://truthsocial.com/post', 'Rob Sand Iowa governor election 2026 ' * 5)
    seed = doc('https://example.gov/old', 'Rob Sand Iowa governor election 2026 ' * 5)
    other = doc('https://example.gov/new', 'Rob Sand Iowa governor election 2026 ' * 5)
    calls = []
    monkeypatch.setattr('app.claim_research_sources.retrieve', lambda q, **k: (calls.append(q[0]) or EvidenceBundle(documents=[other])))
    session = SourceSession(store, seed_documents=[post, seed])
    fact = SimpleNamespace(claims=[SimpleNamespace(claim='Rob Sand Iowa governor election 2026')], scope_tests=[])
    result = sources_for_claims(store, None, fact, [0], session=session, force_discovery=True)
    assert calls and result[0].documents[0].url == other.url
    assert post.url not in {d.url for d in result[0].documents}


def test_duplicate_searches_shared_across_threads(tmp_path, monkeypatch):
    from concurrent.futures import ThreadPoolExecutor
    import time
    store = ResultCache(tmp_path / 'cache.db')
    calls = []
    def retrieve(q, **kw):
        calls.append(q[0])
        time.sleep(.05)
        return EvidenceBundle(documents=[doc('https://example.gov/one', 'Rob Sand Iowa governor election 2026 ' * 5)])
    monkeypatch.setattr('app.claim_research_sources.retrieve', retrieve)
    session = SourceSession(store, max_searches_per_claim=1)
    fact = SimpleNamespace(claims=[SimpleNamespace(claim='Rob Sand Iowa governor election 2026')], scope_tests=[])
    with ThreadPoolExecutor(max_workers=8) as pool:
        results = list(pool.map(lambda _: sources_for_claims(store, None, fact, [0], session=session), range(16)))
    assert len(calls) == 1
    assert all(r[0].documents for r in results)


def test_archive_only_and_search_provenance(tmp_path, monkeypatch):
    store = ResultCache(tmp_path / 'cache.db')
    calls = []
    monkeypatch.setattr('app.claim_research_sources.retrieve', lambda q, **k: (calls.append(q[0]) or EvidenceBundle(documents=[doc('https://example.gov/a', 'Rob Sand Iowa governor election 2026 ' * 5)])))
    session = SourceSession(store, max_searches_per_claim=1)
    fact = SimpleNamespace(claims=[SimpleNamespace(claim='Rob Sand Iowa governor election 2026')], scope_tests=[])
    info = {}
    sources_for_claims(store, None, fact, [0], session=session, archive_only=True, diagnostics=info)
    assert calls == [] and info[0]['searches'] == [] and info[0]['archive_queries']
    sources_for_claims(store, None, fact, [0], session=session, force_discovery=True, diagnostics=info)
    assert info[0]['searches'][0]['source'] == 'discovery'
    sources_for_claims(store, None, fact, [0], session=session, force_discovery=True, diagnostics=info)
    assert info[0]['searches'][0]['source'] == 'session_cache' and len(calls) == 1


def test_empty_lookup_can_retry_within_session(tmp_path, monkeypatch):
    store = ResultCache(tmp_path / 'cache.db')
    attempts = []
    def retrieve(q, **kw):
        attempts.append(q[0])
        if len(attempts) == 1:
            return EvidenceBundle()
        return EvidenceBundle(documents=[doc('https://example.gov/a', 'Rob Sand Iowa governor election 2026 ' * 5)])
    monkeypatch.setattr('app.claim_research_sources.retrieve', retrieve)
    session = SourceSession(store)
    first, second = {}, {}
    assert not session.discover('Rob Sand Iowa governor', 'direct', status=first).documents
    assert first == {'source': 'discovery', 'outcome': 'empty', 'error_code': None, 'retry_after': None}
    assert session.discover('Rob Sand Iowa governor', 'direct', status=second).documents
    assert len(attempts) == 2 and second['outcome'] == 'documents'


def test_failure_backoff_and_retry_diagnostics_are_structured(tmp_path, monkeypatch):
    from app.errors import ServiceError
    store = ResultCache(tmp_path / 'cache.db')
    attempts = []
    def retrieve(q, **kw):
        attempts.append(1)
        if len(attempts) == 1:
            raise ServiceError('review_openai_rate_limited')
        return EvidenceBundle(documents=[doc('https://example.gov/a', 'Rob Sand Iowa governor election 2026 ' * 5)])
    monkeypatch.setattr('app.claim_research_sources.retrieve', retrieve)
    session = SourceSession(store)
    first, blocked, later = {}, {}, {}
    session.discover('Rob Sand Iowa governor', 'direct', status=first)
    session.discover('Rob Sand Iowa governor', 'direct', status=blocked)
    assert first['source'] == 'failed' and first['error_code'] == 'review_openai_rate_limited' and first['retry_after'] == 60
    assert blocked['source'] == 'pending' and blocked['outcome'] == 'blocked'
    assert blocked['error_code'] == 'review_openai_rate_limited' and blocked['retry_after'] > 0
    assert len(attempts) == 1
    with store._connection(write=True) as db:
        db.execute('UPDATE jobs SET retry_at=0')
    assert session.discover('Rob Sand Iowa governor', 'direct', status=later).documents
    assert later['source'] == 'discovery' and later['error_code'] is None and len(attempts) == 2


def test_partial_lookup_is_blocked_not_terminal(tmp_path, monkeypatch):
    store = ResultCache(tmp_path / 'cache.db')
    d = doc('https://example.gov/a', 'Rob Sand Iowa governor election 2026 ' * 5)
    monkeypatch.setattr('app.claim_research_sources.retrieve', lambda *a, **k: EvidenceBundle(documents=[d], limitations=['Some source pages could not be read.']))
    session = SourceSession(store)
    status = {}
    assert session.discover('Rob Sand Iowa governor', 'direct', status=status).documents
    assert status == {'source': 'failed', 'outcome': 'blocked', 'error_code': 'evidence_unavailable', 'retry_after': 60.0}
    again = {}
    session.discover('Rob Sand Iowa governor', 'direct', status=again)
    assert again['source'] == 'pending' and again['error_code'] == 'evidence_unavailable'


def test_audited_quote_is_not_misrepresented_as_fetched_page():
    from app.claim_research_sources import _documents
    record = {'sources': [{'url': 'https://example.gov/report', 'title': 'Report'}],
              'evidence_audit': [{'url': 'https://example.gov/report', 'kind': 'page', 'retrieved_at': '2026-01-01', 'content_sha256': 'full-page-hash'}],
              'evidence_quotes': [{'source_url': 'https://example.gov/report', 'quote': 'A real excerpt of a larger retrieved page.'}]}
    assert list(_documents(record)) == []


def test_fast_terra_search_fetches_only_verified_discovery_urls(tmp_path, monkeypatch):
    from app import contextual_rebuttal as context
    from app.settings import ReviewSettings
    from app.evidence import EvidenceDocument
    import app.openai_review_fallback as api
    cfg = ReviewSettings('openai_fallback', 'gpt-6.2-sol', 'test', '', 1, 1)
    seen = []
    def search(*args, **kwargs):
        seen.append(kwargs)
        return context.SourceSelection(records=[context.SearchRecord(url='https://example.gov/record', title='Official record')]), {'https://example.gov/record'}
    monkeypatch.setattr(api, 'request_openai', search)
    monkeypatch.setattr(context, 'fetch_document', lambda url, title, queries: EvidenceDocument(url=url, title=title, text='Rob Sand Iowa governor election ' * 5, retrieved_at='2026-01-01'))
    session = SourceSession(ResultCache(tmp_path / 'cache.db'), cfg=cfg)
    status = {}
    assert session.discover('Rob Sand Iowa governor election', 'direct', status=status).documents
    assert seen[0]['cfg'].model == 'gpt-6.1-terra'
    assert seen[0]['search'] and seen[0]['fast'] and seen[0]['fast_reasoning'] == 'low'


def test_fast_search_unsupported_uses_independent_search_and_preserves_quota(tmp_path, monkeypatch):
    from app import contextual_rebuttal as context
    from app.errors import ServiceError
    from app.settings import ReviewSettings
    import app.openai_review_fallback as api
    import pytest
    cfg = ReviewSettings('openai_fallback', 'gpt-6.1-terra', 'test', '', 1, 1)
    monkeypatch.setattr(api, 'request_openai', lambda *a, **k: (_ for _ in ()).throw(ServiceError('agent_failed')))
    result = EvidenceBundle(documents=[doc('https://example.gov/a', 'Rob Sand Iowa governor election ' * 5)])
    monkeypatch.setattr(context, 'retrieve', lambda *a, **k: result)
    assert context._discover('Rob Sand Iowa', cfg, fast=True) == result
    monkeypatch.setattr(api, 'request_openai', lambda *a, **k: (_ for _ in ()).throw(ServiceError('review_openai_quota_exhausted')))
    with pytest.raises(ServiceError) as exc:
        context._discover('Rob Sand Iowa', cfg, fast=True)
    assert exc.value.code == 'review_openai_quota_exhausted'


def test_named_subject_and_strong_direct_hit_avoid_redundant_search(tmp_path, monkeypatch):
    store = ResultCache(tmp_path / 'cache.db')
    unrelated = doc('https://example.gov/beach', 'Sand Iowa governor election beach erosion and sand Robbery ' * 5)
    right = doc('https://example.gov/rob', 'Rob Sand Iowa governor election in 2026 ' * 5)
    calls = []
    def retrieve(q, **kw):
        calls.append(q[0])
        return EvidenceBundle(documents=[unrelated, right])
    monkeypatch.setattr('app.claim_research_sources.retrieve', retrieve)
    body = SimpleNamespace(text='Rob Sand won the Iowa governor election in 2026.', context='')
    fact = SimpleNamespace(claims=[SimpleNamespace(claim='Sand is Iowa’s governor-elect in 2026')], scope_tests=[])
    diag = {}
    result = sources_for_claims(store, body, fact, [0], diagnostics=diag)
    assert [d.url for d in result[0].documents] == [right.url]
    assert len(calls) == 1 and len(diag[0]['searches']) == 1


def test_fast_search_rejects_urls_absent_from_tool_sources(monkeypatch):
    from app import contextual_rebuttal as context
    from app.errors import ServiceError
    from app.settings import ReviewSettings
    import app.openai_review_fallback as api
    import pytest
    cfg = ReviewSettings('openai_fallback', 'gpt-6.1-terra', 'test', '', 1, 1)
    record = context.SearchRecord(url='https://example.gov/made-up', title='Official record')
    monkeypatch.setattr(api, 'request_openai', lambda *a, **k: (context.SourceSelection(records=[record]), set()))
    with pytest.raises(ServiceError) as exc:
        context._discover('Rob Sand Iowa', cfg, fast=True)
    assert exc.value.code == 'agent_invalid_response'


def test_quota_retry_after_and_unexpected_failure_release_owned_lease(tmp_path, monkeypatch):
    from app.review_quota import QuotaError
    import pytest
    store = ResultCache(tmp_path / 'cache.db', lease_seconds=900)
    session = SourceSession(store)
    monkeypatch.setattr('app.claim_research_sources.retrieve', lambda *a, **k: (_ for _ in ()).throw(QuotaError('review_openai_rate_limited', 431)))
    status = {}
    session.discover('Iowa governor election', 'direct', status=status)
    assert status['error_code'] == 'review_openai_rate_limited' and status['retry_after'] == 431
    with store._connection() as db:
        row = db.execute('SELECT owner, lease_until, retry_at FROM jobs').fetchone()
        assert row['owner'] is None and row['lease_until'] == 0 and row['retry_at'] > __import__('time').time() + 420
    monkeypatch.setattr('app.claim_research_sources.retrieve', lambda *a, **k: (_ for _ in ()).throw(RuntimeError('unexpected')))
    with pytest.raises(RuntimeError):
        session.discover('Different election case', 'direct')
    with store._connection() as db:
        assert db.execute('SELECT count(*) FROM jobs WHERE owner IS NOT NULL').fetchone()[0] == 0


def test_official_tables_and_releases_rank_with_real_passages(tmp_path):
    # Verbatim passages from public FEC and BEA documents; the table uses TX.
    fec = EvidenceDocument(url='https://www.fec.gov/resources/cms-content/documents/2024presgeresults.pdf', title='FEC official presidential general election results 2024', text='OFFICIAL 2024 PRESIDENTIAL GENERAL ELECTION RESULTS\n\nDONALD J. TRUMP (R)\n\nTN 1,966,865 TX 6,393,597 UT 883,818', retrieved_at='2026-01-01')
    advance = EvidenceDocument(url='https://www.bea.gov/news/2026/gdp-advance-estimate-3rd-quarter-2026', title='GDP (Advance Estimate), 3rd Quarter 2026 | U.S. Bureau of Economic Analysis (BEA)', text='EMBARGOED UNTIL RELEASE AT 8:30 a.m. EDT, Thursday, October 29, 2026\n\nBEA 26—45\n\nGDP (Advance Estimate), 3rd Quarter 2026', retrieved_at='2026-01-01')
    second = EvidenceDocument(url='https://www.bea.gov/news/2026/gdp-second-estimate-and-corporate-profits-3rd-quarter-2026', title='GDP (Second Estimate) and Corporate Profits, 3rd Quarter 2026', text='EMBARGOED UNTIL RELEASE AT 8:30 a.m. EST, Wednesday, November 25, 2026\nBEA 26–50\nGDP (Second Estimate) and Corporate Profits, 3rd Quarter 2026', retrieved_at='2026-01-01')
    store = ResultCache(tmp_path / 'cache.db')
    session = SourceSession(store, seed_documents=[fec, advance, second])
    claims = ['Trump says he received 6.4 million votes in Texas in the 2024 presidential election.', 'BEA published its initial GDP estimate before the November election and issued the second estimate on November 25, 2026.']
    for claim, expected in ((claims[0], {fec.url}), (claims[1], {advance.url, second.url})):
        fact = SimpleNamespace(claims=[SimpleNamespace(claim=claim)], scope_tests=[])
        docs = sources_for_claims(store, SimpleNamespace(text=claim, context=''), fact, [0], session=session, archive_only=True)[0].documents
        assert expected <= {d.url for d in docs[:4]}
        if claim == claims[0]:
            assert 'TX 6,393,597' in docs[0].text


def test_official_roll_surname_requires_verified_name_and_matching_state(tmp_path):
    store = ResultCache(tmp_path / 'cache.db')
    roll = EvidenceDocument(url='https://clerk.house.gov/Votes/2025190', title='House Roll Call 190 H.R. 1', text='Vote Question: On Motion to Concur in the Senate Amendment\n\nSmith Democratic Ohio OH No', retrieved_at='2026-01-01')
    wrong = EvidenceDocument(url='https://clerk.house.gov/Members/S000001', title='Member Profile', text='John Smith Michigan (MI) Member Profile', retrieved_at='2026-01-01')
    right = EvidenceDocument(url='https://clerk.house.gov/Members/S000002', title='Member Profile', text='John Smith Ohio (OH) Member Profile', retrieved_at='2026-01-01')
    session = SourceSession(store, seed_documents=[roll, wrong])
    assert not session.name_matches(roll, ('John', 'Smith'), 'John Smith voted')
    session._add(right)
    assert session.name_matches(roll, ('John', 'Smith'), 'John Smith voted')
    arbitrary = roll.model_copy(update={'url': 'https://example.com/fake-roll'})
    assert not session.name_matches(arbitrary, ('John', 'Smith'), 'John Smith voted')


def test_vote_roll_profile_and_irs_guidance_available_together(tmp_path):
    store = ResultCache(tmp_path / 'cache.db')
    roll = EvidenceDocument(url='https://clerk.house.gov/Votes/2025190', title='Office of the Clerk, U.S. House of Representatives', text='Roll Call 190 | Bill Number: H. R. 1\n\nVote Question: On Motion to Concur in the Senate Amendment\n\nKaptur Democratic Ohio OH No', retrieved_at='2026-01-01')
    profile = EvidenceDocument(url='https://clerk.house.gov/Members/K000009', title='Member Profile', text='Marcy Kaptur\n\nOhio (OH) – 9th, Democrat', retrieved_at='2026-01-01')
    irs = EvidenceDocument(url='https://www.irs.gov/newsroom/working-families-tax-cuts-tax-deductions-for-working-americans-and-seniors', title='Working Families Tax Cuts', text='“No Tax on Tips”\n\nMaximum annual deduction is $25,000;\n\n“No Tax on Overtime”\n\nMaximum annual deduction is $12,500\n\nDeduction for Seniors\n\nindividuals who are age 65 and older may claim an additional deduction of $6,000.', retrieved_at='2026-01-01')
    session = SourceSession(store, seed_documents=[roll, profile, irs])
    claim = 'Trump says Marcy Kaptur voted against measures called no tax on tips, overtime and Social Security.'
    fact = SimpleNamespace(claims=[SimpleNamespace(claim=claim)], scope_tests=[])
    docs = sources_for_claims(store, SimpleNamespace(text=claim, context=''), fact, [0], session=session, archive_only=True)[0].documents
    assert {d.url for d in docs[:4]} == {roll.url, profile.url, irs.url}
