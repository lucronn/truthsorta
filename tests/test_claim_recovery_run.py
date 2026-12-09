from types import SimpleNamespace
import time

from app.claim_recovery_run import Ledger, run_cohort


def identity(body, fact, i):
    return body.item_id + ':' + fact[i]


def candidate(post='1', claims=('alpha', 'beta'), generation=1):
    return (SimpleNamespace(item_id=post), 'key' + str(generation), generation, claims, tuple(range(len(claims))))


def test_success_is_not_rebilled_and_reordering_keeps_identity(tmp_path):
    ledger = Ledger(tmp_path)
    original = [candidate()]
    ledger.sync(original, identity)
    calls = []
    def process(store, session, editor, body, key, gen, fact, indexes, *, ledger):
        calls.append(indexes)
        return {0: 'supported', 1: 'insufficient_record'}
    assert run_cohort(ledger, None, original, identity, process, None, None) == 1
    reordered = [candidate(claims=('beta', 'alpha'), generation=2)]
    ledger.sync(reordered, identity)
    assert run_cohort(ledger, None, reordered, identity, process, None, None) == 0
    assert calls == [(0, 1)]
    from app.evidence import EvidenceDocument
    ledger.save_seeds([EvidenceDocument(url='https://example.org/new', title='New', text='new evidence', retrieved_at='2026-01-01T00:00:00Z')])
    ledger.retry_unresolved()
    def revisit(*args, **kwargs):
        assert args[7] == (0,)
        return {0: 'mixed'}
    assert run_cohort(ledger, None, reordered, identity, revisit, None, None) == 1
    assert ledger.report()['outcomes'] == {'mixed': 1, 'supported': 1}


def test_retry_backoff_is_durable_without_exhausting_eligibility(tmp_path):
    ledger = Ledger(tmp_path)
    cards = [candidate(claims=('alpha',))]
    ledger.sync(cards, identity)
    class Quota(Exception):
        retry_after = 500
    def fail(*args, **kwargs):
        raise Quota()
    assert run_cohort(ledger, None, cards, identity, fail, None, None) == 1
    with ledger.connection() as db:
        row = db.execute('select * from claims').fetchone()
        assert row['state'] == 'retry' and row['retry_at'] >= time.time() + 490
        assert row['outcome'] is None
    assert run_cohort(ledger, None, cards, identity, fail, None, None) == 0
    for _ in range(4):
        with ledger.connection() as db:
            db.execute('update claims set retry_at=0')
        run_cohort(ledger, None, cards, identity, fail, None, None)
    assert ledger.report()['states'] == {'retry': 1}
    with ledger.connection() as db:
        row = db.execute('select attempts,outcome from claims').fetchone()
        assert row['attempts'] == 5 and row['outcome'] is None


def test_interrupted_and_superseded_are_reconciled(tmp_path):
    ledger = Ledger(tmp_path)
    cards = [candidate(claims=('alpha',))]
    ledger.sync(cards, identity)
    selected = ledger.due(cards, identity)
    assert len(selected) == 1
    ledger.recover_interrupted()
    assert ledger.report()['states'] == {'retry': 1}
    with ledger.connection() as db:
        db.execute('update claims set retry_at=0')
    def superseded(*args, **kwargs):
        return {0: 'superseded'}
    run_cohort(ledger, None, cards, identity, superseded, None, None)
    assert ledger.report()['states'] == {'superseded': 1}
    newer = [candidate(claims=('alpha',), generation=2)]
    ledger.sync(newer, identity)
    assert ledger.report()['states'] == {'pending': 1}


def test_scope_sync_and_evidence_epoch(tmp_path):
    ledger = Ledger(tmp_path)
    ledger.sync([candidate('1'), candidate('2')], identity)
    ledger.sync([], identity, {'1'})
    assert ledger.report()['states'] == {'pending': 2, 'withdrawn': 2}
    assert ledger.evidence_epoch == 'initial'
    from app.evidence import EvidenceDocument
    epoch = ledger.save_seeds([EvidenceDocument(url='https://example.org/new', title='New', text='new evidence', retrieved_at='2026-01-01T00:00:00Z')])
    assert Ledger(tmp_path).evidence_epoch == epoch


def test_cli_skips_session_when_no_work_and_uses_long_lease(tmp_path, monkeypatch, capsys):
    from app import claim_recovery_run, claim_recovery, claim_research_sources, review_registry
    settings = {}
    def registry(**kwargs):
        settings.update(kwargs)
        return object()
    monkeypatch.setattr(review_registry, 'ReviewRegistry', registry)
    monkeypatch.setattr(claim_recovery, 'scan_candidates', lambda store, item_ids=None: [])
    def no_session(*args, **kwargs):
        raise AssertionError('empty cohort should not build a source session')
    monkeypatch.setattr(claim_research_sources, 'SourceSession', no_session)
    claim_recovery_run.main(['run', '--state-dir', str(tmp_path)])
    assert settings == {'lease_seconds': 900, 'lock_timeout': 10}
    import json
    result = json.loads(capsys.readouterr().out)
    assert result['posts_submitted'] == 0
    assert result['after']['scope']['post_count'] == 0
    assert 'posts' not in result['after']['scope']


def test_scope_output_and_seed_survive_restart(tmp_path):
    from app.evidence import EvidenceDocument
    ledger = Ledger(tmp_path)
    ledger.sync([candidate('42')], identity)
    assert ledger.report()['scope']['post_count'] == 1
    assert 'posts' not in ledger.report()['scope']
    assert ledger.report(verbose_scope=True)['scope']['posts'] == ['42']
    seed = EvidenceDocument(url='https://example.org', title='Example', text='evidence', retrieved_at='2026-01-01T00:00:00Z')
    ledger.save_seeds([seed])
    assert Ledger(tmp_path).seeds() == [seed]
    assert (tmp_path / 'seeds.jsonl').stat().st_mode & 0o777 == 0o600


def test_seed_union_and_revisit_are_idempotent_per_claim(tmp_path):
    from app.evidence import EvidenceDocument
    ledger = Ledger(tmp_path)
    cards = [candidate()]
    ledger.sync(cards, identity)
    first = EvidenceDocument(url='https://example.org/a', title='A', text='alpha evidence', retrieved_at='2026-01-01T00:00:00Z')
    second = EvidenceDocument(url='https://example.org/b', title='B', text='beta evidence', retrieved_at='2026-01-01T00:00:00Z')
    e1 = ledger.save_seeds([first])
    def unresolved(*args, **kwargs):
        return {0: 'no_documents', 1: 'supported'}
    run_cohort(ledger, None, cards, identity, unresolved, None, None)
    same = first.model_copy(update={'retrieved_at': '2026-02-02T00:00:00Z', 'title': 'Different title'})
    assert ledger.save_seeds([same]) == e1
    ledger.retry_unresolved()
    assert ledger.due(cards, identity) == []
    e2 = ledger.save_seeds([second, same])
    assert e2 != e1 and len(ledger.seeds()) == 2
    ledger.retry_unresolved()
    selected = ledger.due(cards, identity)
    assert [i for i, _ in selected[0][-1]] == [0]
    ledger.finish(selected[0][-1], {0: 'insufficient_record'})
    assert ledger.save_seeds([same, second]) == e2
    ledger.retry_unresolved()
    assert ledger.due(cards, identity) == []
    assert Ledger(tmp_path).evidence_epoch == e2


def test_elapsed_election_requeued_once_and_excludes_conditional(tmp_path):
    from datetime import date
    ledger = Ledger(tmp_path)
    body = SimpleNamespace(item_id='1', presidential_post=True, context='Author: @realDonaldTrump. Posted: 2026-10-01T12:00:00Z. ')
    claims = [SimpleNamespace(claim='Trump predicts Alice will win the 2026 Senate election.'),
              SimpleNamespace(claim='If Bob wins the 2026 Senate election, Bob will lower taxes.'),
              SimpleNamespace(claim='Trump predicts Carol will win the 2026 Senate primary election.')]
    fact = SimpleNamespace(claims=claims)
    def claim_id(body, fact, i):
        return str(i)
    cards = [(body, 'key', 1, fact, (0, 1, 2))]
    ledger.sync(cards, claim_id)
    selected = ledger.due(cards, claim_id)[0][-1]
    ledger.finish(selected, {0: 'future_outcome', 1: 'future_outcome', 2: 'future_outcome'})
    ledger.retry_elapsed_elections(cards, claim_id, date(2026, 11, 3))
    assert ledger.due(cards, claim_id) == []
    ledger.retry_elapsed_elections(cards, claim_id, date(2026, 11, 4))
    selected = ledger.due(cards, claim_id)[0][-1]
    assert selected == [(0, '0')]
    assert ledger.card_epoch(selected).endswith(':election:2026')
    ledger.finish(selected, {0: 'future_outcome'})
    ledger.retry_elapsed_elections(cards, claim_id, date(2026, 11, 5))
    assert ledger.due(cards, claim_id) == []
    assert ledger.report()['outcomes'] == {'future_outcome': 3}


def test_only_started_workers_reserve_claims(tmp_path):
    import threading
    ledger = Ledger(tmp_path)
    cards = [candidate(str(i), claims=('alpha',)) for i in range(3)]
    ledger.sync(cards, identity)
    started, release = threading.Event(), threading.Event()
    def process(*args, **kwargs):
        started.set()
        assert release.wait(10)
        return {0: 'supported'}
    thread = threading.Thread(target=run_cohort, args=(ledger, None, cards, identity, process, None, None), kwargs={'workers': 1})
    thread.start()
    try:
        assert started.wait(10)
        with ledger.connection() as db:
            rows = db.execute('SELECT state,attempts FROM claims ORDER BY post_id').fetchall()
            assert [(r['state'], r['attempts']) for r in rows] == [('working', 1), ('pending', 0), ('pending', 0)]
        assert ledger.report()['active_posts'] == 1
    finally:
        release.set()
        thread.join(10)
    assert not thread.is_alive()
    assert ledger.report()['outcomes'] == {'supported': 3}
