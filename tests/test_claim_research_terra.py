from dataclasses import replace

import pytest
import hashlib

from app import claim_research_terra as terra
from app.evidence import EvidenceBundle, EvidenceDocument
from app.review_models import FactReview, ReviewRequest
from app.settings import ReviewSettings
from test_reader import fact_content


QUOTE = "Construction began in 1792 and was completed in 1800."


def setup():
    data = fact_content()
    data['claims'] += [
        dict(claim='The White House was completed in 1792.', verdict='unverifiable', explanation='Unknown.', source_urls=[]),
        dict(claim='A different building opened in 1792.', verdict='unverifiable', explanation='Unknown.', source_urls=[]),
        dict(claim='A future event will happen.', verdict='unverifiable', explanation='Unknown.', source_urls=[]),
    ]
    fact = FactReview(**data, provider='mercury', model='mercury', checked_at='2026-11-27',
                      verification_method='web_sources', sources_checked=True, images_included=0, latency_ms=1)
    body = ReviewRequest(item_id='123', text='The White House was completed in 1792.')
    cfg = ReviewSettings('openai_fallback', 'gpt-6.1-terra', 'test', '', 10, 10)
    doc = EvidenceDocument(url='https://nps.gov/house', title='NPS', text='Official record: ' + QUOTE,
                           retrieved_at='2026-11-27')
    return body, fact, cfg, doc


def row(i, source, quote=QUOTE, verdict='disputed'):
    return terra.Answer(claim_index=i, verdict=verdict, explanation='The official record gives a different completion date.',
                        source_id=source, passage_id=(source + 'p0') if source else None, quote=quote, reason='insufficient_record' if verdict == 'unverifiable' else None)


def test_grounding_cross_claim_isolation_and_unchanged_rows(monkeypatch):
    body, fact, cfg, doc = setup()
    calls = []
    def request(instructions, payload, images, model, **kwargs):
        calls.append((payload, kwargs))
        return terra.Answers(claims=[row(1, 'c1s0'), row(2, 'c1s0')]), set()
    monkeypatch.setattr(terra, 'request_openai', request)
    result, metrics = terra.resolve_claims(body, fact, {1: EvidenceBundle(documents=[doc]), 2: EvidenceBundle(documents=[doc]),
                                                       3: EvidenceBundle(), 0: EvidenceBundle(documents=[doc])}, cfg=cfg)
    assert metrics['statuses'] == {1: 'resolved', 2: 'invalid_response', 3: 'no_documents'}
    assert result.claims[0] == fact.claims[0] and result.claims[2:] == fact.claims[2:]
    assert result.claims[1].claim == fact.claims[1].claim and result.claims[1].verdict == 'disputed'
    assert result.evidence_quotes[-1].quote == QUOTE
    assert result.evidence_audit[-1].content_sha256 == hashlib.sha256(doc.text.encode()).hexdigest()
    assert result.final_review is None
    assert len(calls) == 1 and calls[0][1]['fast'] and calls[0][1]['fast_reasoning'] == 'low'
    assert calls[0][1]['pace_rate'] is True
    assert calls[0][1]['cfg'].model == 'gpt-6.1-terra'


def test_quote_and_document_ids_are_both_required(monkeypatch):
    body, fact, cfg, doc = setup()
    monkeypatch.setattr(terra, 'request_openai', lambda *a, **kw: (
        terra.Answers(claims=[row(1, 'c1s0', quote='Invented passage not in the source.'), row(2, 'c2s4')]), set()))
    result, metrics = terra.resolve_claims(body, fact, {1: EvidenceBundle(documents=[doc]), 2: EvidenceBundle(documents=[doc])}, cfg=cfg)
    assert result is fact
    assert set(metrics['statuses'].values()) == {'invalid_response'}


def test_inconclusive_and_empty_are_distinct(monkeypatch):
    body, fact, cfg, doc = setup()
    monkeypatch.setattr(terra, 'request_openai', lambda *a, **kw: (
        terra.Answers(claims=[row(1, None, quote=None, verdict='unverifiable')]), set()))
    result, metrics = terra.resolve_claims(body, fact, {1: EvidenceBundle(documents=[doc]), 2: EvidenceBundle()}, cfg=cfg)
    assert metrics['statuses'] == {1: 'inconclusive', 2: 'no_documents'}
    assert result.claims[0] == fact.claims[0] and result.claims[2:] == fact.claims[2:]
    assert result.claims[1].claim == fact.claims[1].claim and result.claims[1].verdict == 'unverifiable'
    assert result.claim_research[-1].status == 'inconclusive'
    assert result.claim_research[-1].sources_reviewed == 1


def test_transport_sets_priority_and_low_without_changing_sol(monkeypatch):
    import httpx
    from app import openai_review_fallback as fallback
    body, fact, cfg, doc = setup()
    seen = []
    class Quota:
        def __init__(self, cfg): pass
        def reserve(self): pass
    class Client:
        def __init__(self, **kwargs): pass
        def __enter__(self): return self
        def __exit__(self, *args): pass
        def post(self, endpoint, *, json, headers):
            seen.append(json)
            return httpx.Response(200, json={'status': 'completed', 'service_tier': 'priority',
                'model': json['model'], 'output': [{'type': 'message', 'content': [
                    {'type': 'output_text', 'text': '{"claims":[]}'}]}]})
    monkeypatch.setattr(fallback, 'ReviewQuota', Quota)
    monkeypatch.setattr(fallback, '_http_client', Client)
    fallback.request_openai('', {}, [], terra.Answers, cfg=cfg, cap=3, tokens=100, fast=True, fast_reasoning='low')
    fallback.request_openai('', {}, [], terra.Answers, cfg=replace(cfg, model='gpt-6.2-sol'), cap=3, tokens=100, fast=True)
    assert seen[0]['service_tier'] == 'priority' and seen[0]['reasoning'] == {'effort': 'low'}
    assert seen[1]['service_tier'] == 'priority' and seen[1]['reasoning'] == {'effort': 'medium'}


def test_future_ideology_prediction_preserves_observable_predicate(monkeypatch):
    body, fact, cfg, doc = setup()
    original = fact.claims[1].model_copy(update={"claim": "The party endorses socialism and will impose it next year."})
    claims = list(fact.claims)
    claims[1] = original
    fact = fact.model_copy(update={"claims": claims})
    answer = terra.Answer(claim_index=1, verdict="unverifiable", source_id=None, passage_id=None, quote=None,
        reason="future_outcome", explanation="Whether the party will impose socialism next year is a future outcome; its present endorsement is a separate observable claim.")
    monkeypatch.setattr(terra, 'request_openai', lambda *a, **kw: (terra.Answers(claims=[answer]), set()))
    result, metrics = terra.resolve_claims(body, fact, {1: EvidenceBundle(documents=[doc])}, cfg=cfg)
    assert result.claims[1].claim == original.claim and result.claims[1].verdict == 'unverifiable'
    assert 'present endorsement' in result.claims[1].explanation
    assert metrics['reasons'][1] == 'future_outcome'


def test_malformed_rows_do_not_discard_valid_neighbor():
    import json
    valid = row(1, 'c1s0').model_dump()
    malformed = {'claim_index': 2, 'verdict': 'bogus'}
    parsed = terra.Answers.model_validate_json(json.dumps({'claims': [valid, malformed]}))
    assert [item.claim_index for item in parsed.claims] == [1]
    parsed = terra.Answers.model_validate_json(json.dumps({'claims': [valid, {'claim_index': 1}]}))
    assert not parsed.claims


def test_claim_scopes_remain_distinct_and_citations_are_only_sent_passages(monkeypatch):
    from app.review_models import FinalCardReview
    body, fact, cfg, doc = setup()
    claims = list(fact.claims)
    claims[1] = claims[1].model_copy(update={'claim': 'On Monday, 100 adults were admitted.'})
    claims[2] = claims[2].model_copy(update={'claim': 'On Monday, 100 children were admitted.'})
    stamp = FinalCardReview(model='gpt-6.2-sol', service_tier='fast', policy='test', checked_at='2026-11-27',
                            outcome='approved', changed_fields=[], subject_hash='a', draft_hash='b', result_hash='c')
    fact = fact.model_copy(update={'claims': claims, 'final_review': stamp})
    adults = 'On Monday, 100 adults were admitted to the hospital.'
    doc = doc.model_copy(update={'text': adults})
    def request(instructions, payload, images, model, **kwargs):
        assert len(payload['claims']) == 2
        assert payload['claims'][0]['documents'][0]['url'] == doc.url
        assert 'as_of_date' in payload
        return terra.Answers(claims=[terra.Answer(claim_index=1, verdict='supported', explanation='The record counts adults.',
            source_id='c1s0', passage_id='c1s0p0', quote=adults, reason=None),
            terra.Answer(claim_index=2, verdict='unverifiable', explanation='The adult count does not establish how many children were admitted.',
            source_id=None, passage_id=None, quote=None, reason='insufficient_record')]), set()
    monkeypatch.setattr(terra, 'request_openai', request)
    result, metrics = terra.resolve_claims(body, fact, {1: EvidenceBundle(documents=[doc]), 2: EvidenceBundle(documents=[doc])},
                                         cfg=cfg, queries_by_index={1: ['Monday adult admission count']})
    assert result.claims[0] == fact.claims[0]
    assert result.claims[1].verdict == 'supported' and result.claims[2].verdict == 'unverifiable'
    assert result.claim_research[0].query == 'Monday adult admission count'
    assert result.final_review is None
    assert metrics['reasons'][2] == 'insufficient_record'


def test_unsent_passage_and_quota_are_not_research_outcomes(monkeypatch):
    from app.review_quota import QuotaError
    body, fact, cfg, doc = setup()
    parts = [f'Construction record section {i} ' + ('x' * 250) + '.' for i in range(8)]
    hidden = 'A separate archived passage about unrelated wildlife.'
    doc = doc.model_copy(update={'text': '\n\n'.join(parts + [hidden])})
    def request(instructions, payload, images, model, **kwargs):
        sent = payload['claims'][0]['documents'][0]['passages']
        assert all(hidden not in p['text'] for p in sent)
        return terra.Answers(claims=[terra.Answer(claim_index=1, verdict='disputed', explanation='The date differs.',
            source_id='c1s0', passage_id=sent[0]['passage_id'], quote=hidden, reason=None)]), set()
    monkeypatch.setattr(terra, 'request_openai', request)
    result, metrics = terra.resolve_claims(body, fact, {1: EvidenceBundle(documents=[doc])}, cfg=cfg)
    assert result is fact and metrics['statuses'][1] == 'invalid_response'
    def limited(*args, **kwargs):
        raise QuotaError('review_openai_rate_limited', 120)
    monkeypatch.setattr(terra, 'request_openai', limited)
    result, metrics = terra.resolve_claims(body, fact, {1: EvidenceBundle(documents=[doc])}, cfg=cfg)
    assert result is fact and metrics['errors'][1] == {'code': 'review_openai_rate_limited', 'retry_after': 120}


def test_specific_limit_replaces_long_boilerplate_preserving_research_metadata(monkeypatch):
    from app.review_models import ClaimResearch
    body, fact, cfg, doc = setup()
    claims = list(fact.claims)
    claims[1] = claims[1].model_copy(update={'explanation': 'The earlier search did not find enough evidence to verify this uncertain assertion in the available record.'})
    old = ClaimResearch(claim_index=1, query='Actual earlier city records search', status='inconclusive', sources_reviewed=3)
    fact = fact.model_copy(update={'claims': claims, 'claim_research': [old]})
    answer = terra.Answer(claim_index=1, verdict='unverifiable', source_id=None, passage_id=None, quote=None,
        reason='future_outcome', explanation='The proposed 2028 outcome has not yet occurred.')
    monkeypatch.setattr(terra, 'request_openai', lambda *a, **kw: (terra.Answers(claims=[answer]), set()))
    result, metrics = terra.resolve_claims(body, fact, {1: EvidenceBundle(documents=[doc])}, cfg=cfg)
    assert result.claims[1].explanation == answer.explanation
    assert result.claim_research[0].query == old.query and result.claim_research[0].sources_reviewed == 3
    assert metrics['reasons'][1] == 'future_outcome'


def test_specific_prior_finding_is_kept_with_new_limit(monkeypatch):
    body, fact, cfg, doc = setup()
    claims = list(fact.claims)
    old = 'The city council adopted a resolution in 2024.'
    claims[1] = claims[1].model_copy(update={'explanation': old})
    fact = fact.model_copy(update={'claims': claims})
    answer = terra.Answer(claim_index=1, verdict='unverifiable', source_id=None, passage_id=None, quote=None,
        reason='future_outcome', explanation='The proposed 2028 outcome has not yet occurred.')
    monkeypatch.setattr(terra, 'request_openai', lambda *a, **kw: (terra.Answers(claims=[answer]), set()))
    result, _ = terra.resolve_claims(body, fact, {1: EvidenceBundle(documents=[doc])}, cfg=cfg)
    assert old in result.claims[1].explanation and answer.explanation in result.claims[1].explanation


def test_default_uses_configured_openai_fallback_provider(monkeypatch):
    body, fact, cfg, doc = setup()
    monkeypatch.setenv('REVIEW_OPENAI_FALLBACK', '1')
    seen = []
    def request(*args, **kw):
        seen.append(kw['cfg'])
        return terra.Answers(claims=[row(1, 'c1s0')]), set()
    monkeypatch.setattr(terra, 'request_openai', request)
    result, _ = terra.resolve_claims(body, fact, {1: EvidenceBundle(documents=[doc])})
    assert seen[0].provider == 'openai_fallback' and seen[0].model == 'gpt-6.1-terra'
    assert result.claims[1].verdict == 'disputed'


def test_conflicting_cached_source_hash_never_reuses_existing_audit(monkeypatch):
    from app.review_models import EvidenceAudit, Source
    body, fact, cfg, doc = setup()
    old = EvidenceAudit(url=doc.url, kind='page', retrieved_at='2026-11-01', content_sha256='a' * 64)
    claims = list(fact.claims)
    claims[0] = claims[0].model_copy(update={'source_urls': [doc.url]})
    fact = fact.model_copy(update={'evidence_audit': [old], 'claims': claims,
                                   'sources': [*fact.sources, Source(url=doc.url, title=doc.title)]})
    monkeypatch.setattr(terra, 'request_openai', lambda *a, **kw: (terra.Answers(claims=[row(1, 'c1s0')]), set()))
    result, metrics = terra.resolve_claims(body, fact, {1: EvidenceBundle(documents=[doc])}, cfg=cfg)
    assert result is fact and metrics['statuses'][1] == 'no_documents'


def contextual_fact(fact, *, baseline):
    from app.contextual_rebuttal import ContextReport, DocumentedFinding, ScopeTest
    from app.review_models import ClaimResearch, EvidenceAudit, EvidenceQuote, Source
    url = 'https://records.example.org/baseline'
    old_quote = 'The city had 100 bridge visitors in 2020.'
    digest = hashlib.sha256(old_quote.encode()).hexdigest()
    point = DocumentedFinding(publisher='City archives', verb='reported', fact='that the city had 100 visitors in 2020',
        topic='', source_url=url, title='City archive', quote=old_quote, retrieved_at='2026-11-01', content_sha256=digest) if baseline else None
    scope = ScopeTest(claim_index=1, metric=None, group=None, timeframe=None, premise='The bridge was unusually busy.',
                      baseline_query='City visitor counts', counter_query='Bridge traffic comparisons')
    report = ContextReport(framing=scope.framing, baseline=point, counter_context=[], sources_reviewed=1 if baseline else 0)
    claim = fact.claims[1].model_copy(update={'explanation': 'The available city baseline counted 100 visitors in 2020.' if baseline else 'The comparison period and population are unspecified.',
                                               'source_urls': [url] if baseline else []})
    data = fact.model_dump()
    data['claims'][1] = claim
    data['claim_research'] = [ClaimResearch(claim_index=1, query='City visitor counts', status='inconclusive',
                                           sources_reviewed=report.sources_reviewed, scope=scope, rebuttal=report)]
    if baseline:
        data['sources'].append(Source(url=url, title='City archive'))
        data['evidence_quotes'].append(EvidenceQuote(claim_index=1, source_url=url, quote=old_quote))
        data['evidence_audit'].append(EvidenceAudit(url=url, retrieved_at='2026-11-01', kind='page', content_sha256=digest))
    return FactReview.model_validate(data)


@pytest.mark.parametrize('baseline, expected', [(True, 'context_retained'), (False, 'inconclusive')])
def test_contextual_rebuttal_without_better_evidence_remains_intact(monkeypatch, baseline, expected):
    body, fact, cfg, doc = setup()
    fact = contextual_fact(fact, baseline=baseline)
    answer = terra.Answer(claim_index=1, verdict='unverifiable', source_id=None, passage_id=None, quote=None,
        reason='missing_scope', explanation='The comparison period and population are unspecified.')
    monkeypatch.setattr(terra, 'request_openai', lambda *a, **kw: (terra.Answers(claims=[answer]), set()))
    result, metrics = terra.resolve_claims(body, fact, {1: EvidenceBundle(documents=[doc])}, cfg=cfg)
    assert result is fact and metrics['statuses'][1] == expected and metrics['reasons'][1] == 'missing_scope'


def test_new_direct_evidence_retains_contextual_passages_and_explanation(monkeypatch):
    body, fact, cfg, doc = setup()
    fact = contextual_fact(fact, baseline=True)
    monkeypatch.setattr(terra, 'request_openai', lambda *a, **kw: (terra.Answers(claims=[row(1, 'c1s0')]), set()))
    result, metrics = terra.resolve_claims(body, fact, {1: EvidenceBundle(documents=[doc])}, cfg=cfg)
    assert metrics['statuses'][1] == 'resolved' and result.claims[1].verdict == 'disputed'
    assert set(fact.claims[1].source_urls) < set(result.claims[1].source_urls)
    assert fact.evidence_quotes[0] in result.evidence_quotes and fact.evidence_audit[0] in result.evidence_audit
    assert fact.claims[1].explanation in result.claims[1].explanation
    assert result.claim_research[0].scope == fact.claim_research[0].scope
    assert result.claim_research[0].rebuttal is None


def test_elapsed_election_prediction_requires_results_but_preserves_endorsement(monkeypatch):
    from datetime import datetime
    class Frozen(datetime):
        @classmethod
        def now(cls, tz=None):
            return cls(2026, 12, 6, tzinfo=tz)
    monkeypatch.setattr(terra, 'datetime', Frozen)
    body, fact, cfg, doc = setup()
    claim = 'The author endorsed Alice, who will win the 2026 U.S. election.'
    body = body.model_copy(update={'text': claim, 'context': 'Author: @realDonaldTrump. Posted: 2026-10-15.'})
    claims = list(fact.claims)
    claims[1] = claims[1].model_copy(update={'claim': claim, 'explanation': 'The endorsement is documented; the winner is not established.'})
    fact = fact.model_copy(update={'claims': claims})
    answer = terra.Answer(claim_index=1, verdict='unverifiable', source_id=None, passage_id=None, quote=None,
        reason='future_outcome', explanation='The election winner is a future outcome that cannot yet be established.')
    monkeypatch.setattr(terra, 'request_openai', lambda *a, **kw: (terra.Answers(claims=[answer]), set()))
    result, metrics = terra.resolve_claims(body, fact, {1: EvidenceBundle(documents=[doc])}, cfg=cfg)
    assert metrics['reasons'][1] == 'insufficient_record' and result.claims[1].verdict == 'unverifiable'
    assert result.claims[1].claim == claim and 'endorsement is documented' in result.claims[1].explanation
    assert 'election date has passed' in result.claims[1].explanation
    result_quote = 'The author endorsed Alice; official 2026 U.S. election returns show Alice lost the race.'
    election_doc = doc.model_copy(update={'text': result_quote})
    answer = terra.Answer(claim_index=1, verdict='mixed', source_id='c1s0', passage_id='c1s0p0', quote=result_quote,
        reason=None, explanation='The endorsement occurred, but official returns show Alice lost.')
    monkeypatch.setattr(terra, 'request_openai', lambda *a, **kw: (terra.Answers(claims=[answer]), set()))
    result, metrics = terra.resolve_claims(body, fact, {1: EvidenceBundle(documents=[election_doc])}, cfg=cfg)
    assert metrics['statuses'][1] == 'resolved' and result.claims[1].verdict == 'mixed'
    assert result.evidence_quotes[-1].quote == result_quote


def test_election_guard_respects_future_and_contingent_promises():
    from datetime import date
    body, _, _, _ = setup()
    body = body.model_copy(update={'context': 'Author: @realDonaldTrump. Posted: 2026-10-15.'})
    past = date(2026, 12, 6)
    assert terra._elapsed_election_prediction(body, 'Alice will win the 2026 election.', past)
    assert not terra._elapsed_election_prediction(body, 'Alice will win the 2026 election.', date(2026, 10, 15))
    assert not terra._elapsed_election_prediction(body, 'If Alice wins the 2026 election, she will cut taxes.', past)
    assert not terra._elapsed_election_prediction(body, 'Alice will win the 2026 runoff election.', past)
    assert not terra._elapsed_election_prediction(body, 'Alice will win the 2026 special election.', past)
    assert not terra._elapsed_election_prediction(body, 'Alice will win the 2028 election.', past)


def test_prompt_distinguishes_claim_wrapper_from_dated_speech_event(monkeypatch):
    body, fact, cfg, doc = setup()
    claims = list(fact.claims)
    claims[1] = claims[1].model_copy(update={'claim': 'Trump says the bridge opened in 1792.'})
    claims[2] = claims[2].model_copy(update={'claim': 'Trump endorsed Alice on October 15, 2026.'})
    fact = fact.model_copy(update={'claims': claims})
    statement = 'Trump said the bridge opened in 1792 and endorsed Alice on October 15, 2026.'
    document = doc.model_copy(update={'text': statement})
    def request(instructions, payload, images, model, **kwargs):
        assert 'quoting Trump does not establish X' in instructions
        assert 'historical claim' in instructions and 'actual event' in instructions
        return terra.Answers(claims=[
            terra.Answer(claim_index=1, verdict='unverifiable', source_id=None, passage_id=None, quote=None,
                reason='insufficient_record', explanation='The quotation establishes what Trump said, not when the bridge opened.'),
            terra.Answer(claim_index=2, verdict='supported', source_id='c2s0', passage_id='c2s0p0', quote=statement,
                reason=None, explanation='The report documents the endorsement on October 15, 2026.')]), set()
    monkeypatch.setattr(terra, 'request_openai', request)
    result, metrics = terra.resolve_claims(body, fact, {1: EvidenceBundle(documents=[document]),
                                                       2: EvidenceBundle(documents=[document])}, cfg=cfg)
    assert result.claims[1].verdict == 'unverifiable' and metrics['reasons'][1] == 'insufficient_record'
    assert result.claims[2].verdict == 'supported' and result.evidence_quotes[-1].quote == statement


def test_ranked_raw_windows_include_election_outcome_and_texas_lines():
    outcome = 'The Associated Press called the race for Sand on Tuesday evening.'
    article = ('Election coverage and headline\n' + ('Navigation links and unrelated weather reports.\n' * 35)
               + 'The Associated Press called the\nrace for Sand on Tuesday evening.\n' + ('Other races.\n' * 40))
    pieces = terra._raw_passages(article, 'Sand won the Iowa governor election', 'Iowa election results', [])
    assert any('called the\nrace for Sand' in passage for passage in pieces)
    assert all(part in article for part in pieces)
    text = ('FEDERAL ELECTION COMMISSION\nPRESIDENTIAL CANDIDATE DONALD TRUMP\n'
            + ('Candidate totals from other states.\n' * 80)
            + 'TN 1,966,865\nTX 6,393,597\nUT 883,818\n' + ('Other candidates.\n' * 40))
    pieces = terra._raw_passages(text, 'Trump received 6,393,597 votes in Texas', '2024 presidential results', [])
    assert 'PRESIDENTIAL CANDIDATE DONALD TRUMP' in pieces[0]
    assert any('TX 6,393,597' in part for part in pieces)
    assert all(part in text for part in pieces)


def test_compound_evidence_uses_multiple_documents_and_raw_quotes(monkeypatch):
    body, fact, cfg, doc = setup()
    claims = list(fact.claims)
    claims[1] = claims[1].model_copy(update={'claim': 'The agency released advance and second estimates in October and November.'})
    fact = fact.model_copy(update={'claims': claims})
    first = doc.model_copy(update={'url': 'https://bea.gov/advance', 'title': 'Advance estimate',
        'text': 'October 30, 2026\nBEA News Release\nThe advance\nestimate was released today.'})
    second = doc.model_copy(update={'url': 'https://bea.gov/second', 'title': 'Second estimate',
        'text': 'November 26, 2026\nBEA News Release\nThe second\nestimate was released today.'})
    def request(instructions, payload, images, model, **kwargs):
        documents = payload['claims'][0]['documents']
        assert len(documents) == 2 and 'October 30, 2026' in documents[0]['passages'][0]['text']
        assert 'November 26, 2026' in documents[1]['passages'][0]['text']
        return terra.Answers(claims=[terra.Answer(claim_index=1, verdict='supported', reason=None,
            explanation='The releases carry the cited dates.', source_id='c1s0', passage_id='c1s0p0',
            quote='October 30, 2026 BEA News Release The advance estimate was released today.',
            extra_citations=[terra.Citation(source_id='c1s1', passage_id='c1s1p0',
                quote='November 26, 2026 BEA News Release The second estimate was released today.')])]), set()
    monkeypatch.setattr(terra, 'request_openai', request)
    result, metrics = terra.resolve_claims(body, fact, {1: EvidenceBundle(documents=[first, second])}, cfg=cfg)
    assert metrics['statuses'][1] == 'resolved'
    assert result.claims[1].source_urls == [first.url, second.url]
    assert result.evidence_quotes[-2].quote == first.text and result.evidence_quotes[-1].quote == second.text
    assert {a.content_sha256 for a in result.evidence_audit[-2:]} == {
        hashlib.sha256(first.text.encode()).hexdigest(), hashlib.sha256(second.text.encode()).hexdigest()}
    assert 'extra_citations' in terra.Answers.model_json_schema()['$defs']['Answer']['required']


def test_bad_additional_citation_rejects_whole_claim(monkeypatch):
    body, fact, cfg, doc = setup()
    answer = row(1, 'c1s0').model_copy(update={'extra_citations': [terra.Citation(
        source_id='c2s0', passage_id='c2s0p0', quote=QUOTE)]})
    monkeypatch.setattr(terra, 'request_openai', lambda *a, **kw: (terra.Answers(claims=[answer]), set()))
    result, metrics = terra.resolve_claims(body, fact, {1: EvidenceBundle(documents=[doc])}, cfg=cfg)
    assert result is fact and metrics['statuses'][1] == 'invalid_response'


def test_multiple_citations_from_one_page_share_one_audit(monkeypatch):
    body, fact, cfg, doc = setup()
    claims = list(fact.claims)
    claims[1] = claims[1].model_copy(update={'claim': 'Advance and second estimates were released in October and November 2026.'})
    fact = fact.model_copy(update={'claims': claims})
    content = 'October 30, 2026. Advance estimate released.\nNovember 26, 2026. Second estimate released.'
    doc = doc.model_copy(update={'text': content})
    answer = terra.Answer(claim_index=1, verdict='supported', reason=None, source_id='c1s0', passage_id='c1s0p0',
        quote='October 30, 2026. Advance estimate released.', explanation='The release timeline provides both dates.',
        extra_citations=[terra.Citation(source_id='c1s0', passage_id='c1s0p0',
                                        quote='November 26, 2026. Second estimate released.')])
    monkeypatch.setattr(terra, 'request_openai', lambda *a, **kw: (terra.Answers(claims=[answer]), set()))
    result, metrics = terra.resolve_claims(body, fact, {1: EvidenceBundle(documents=[doc])}, cfg=cfg)
    assert metrics['statuses'][1] == 'resolved'
    assert result.claims[1].source_urls == [doc.url]
    assert [q.quote for q in result.evidence_quotes[-2:]] == [answer.quote, answer.extra_citations[0].quote]
    assert len([a for a in result.evidence_audit if a.url == doc.url]) == 1


def test_replacing_prior_target_citations_passes_actual_final_editor(monkeypatch):
    from app import card_review
    from app.review_models import EvidenceAudit, EvidenceQuote, Source
    from test_card_review import decision
    body, fact, cfg, doc = setup()
    old_url = 'https://example.org/old-target'
    old_text = 'The old incomplete article mentioned the building.'
    other_url = fact.claims[0].source_urls[0]
    other_text = 'The independent source confirms the prior assertion.'
    claims = list(fact.claims)
    claims[1] = claims[1].model_copy(update={'source_urls': [old_url]})
    data = fact.model_dump()
    data.update(claims=claims, sources=[*fact.sources, Source(url=old_url, title='Old article')],
        evidence_quotes=[EvidenceQuote(claim_index=0, source_url=other_url, quote=other_text),
                         EvidenceQuote(claim_index=1, source_url=old_url, quote=old_text)],
        evidence_audit=[EvidenceAudit(url=other_url, retrieved_at='2026-11-01', kind='page', content_sha256='a' * 64),
                        EvidenceAudit(url=old_url, retrieved_at='2026-11-01', kind='page', content_sha256='b' * 64)])
    fact = FactReview.model_validate(data)
    monkeypatch.setattr(terra, 'request_openai', lambda *a, **kw: (terra.Answers(claims=[row(1, 'c1s0')]), set()))
    result, metrics = terra.resolve_claims(body, fact, {1: EvidenceBundle(documents=[doc])}, cfg=cfg)
    assert metrics['statuses'][1] == 'resolved'
    assert fact.evidence_quotes[0] in result.evidence_quotes and fact.evidence_quotes[1] not in result.evidence_quotes
    assert old_url not in {source.url for source in result.sources}
    assert old_url not in {audit.url for audit in result.evidence_audit}
    final, _ = card_review._apply(body, result, decision(), {})
    assert final.claims[1].verdict == 'disputed'


def test_target_only_old_audit_can_be_replaced(monkeypatch):
    from app.review_models import EvidenceAudit, EvidenceQuote, Source
    body, fact, cfg, doc = setup()
    claims = list(fact.claims)
    claims[1] = claims[1].model_copy(update={'source_urls': [doc.url]})
    old_quote = 'An earlier version of the record had uncertain wording.'
    data = fact.model_dump()
    data.update(claims=claims, sources=[*fact.sources, Source(url=doc.url, title='Old record')],
                evidence_quotes=[EvidenceQuote(claim_index=1, source_url=doc.url, quote=old_quote)],
                evidence_audit=[EvidenceAudit(url=doc.url, kind='page', retrieved_at='2026-11-01', content_sha256='a' * 64)])
    fact = FactReview.model_validate(data)
    monkeypatch.setattr(terra, 'request_openai', lambda *a, **kw: (terra.Answers(claims=[row(1, 'c1s0')]), set()))
    result, metrics = terra.resolve_claims(body, fact, {1: EvidenceBundle(documents=[doc])}, cfg=cfg)
    assert metrics['statuses'][1] == 'resolved'
    assert result.evidence_audit[-1].content_sha256 == hashlib.sha256(doc.text.encode()).hexdigest()
    assert [q.quote for q in result.evidence_quotes if q.claim_index == 1] == [QUOTE]


def test_fallback_resolved_indexes_survive_later_claim_pass(monkeypatch):
    body, fact, cfg, doc = setup()
    def request(instructions, payload, images, model, **kwargs):
        i = payload['claims'][0]['claim_index']
        return terra.Answers(claims=[row(i, f'c{i}s0')]), set()
    monkeypatch.setattr(terra, 'request_openai', request)
    first, _ = terra.resolve_claims(body, fact, {1: EvidenceBundle(documents=[doc])}, cfg=cfg)
    second, _ = terra.resolve_claims(body, first, {2: EvidenceBundle(documents=[doc])}, cfg=cfg)
    assert first.review_fallback.resolved_claim_indices == [1]
    assert second.review_fallback.resolved_claim_indices == [1, 2]
    assert second.claims[1] == first.claims[1] and first.evidence_quotes[-1] in second.evidence_quotes


def test_contextual_baseline_protects_prior_same_url_hash(monkeypatch):
    body, fact, cfg, doc = setup()
    fact = contextual_fact(fact, baseline=True)
    url = fact.claims[1].source_urls[0]
    doc = doc.model_copy(update={'url': url})
    monkeypatch.setattr(terra, 'request_openai', lambda *a, **kw: (terra.Answers(claims=[row(1, 'c1s0')]), set()))
    result, metrics = terra.resolve_claims(body, fact, {1: EvidenceBundle(documents=[doc])}, cfg=cfg)
    assert result is fact and metrics['statuses'][1] == 'no_documents'


def test_harm_finding_protects_prior_same_url_hash(monkeypatch):
    from app.review_models import EvidenceAudit, HarmFinding, Source
    body, fact, cfg, doc = setup()
    finding = HarmFinding(category='harassment', status='possible', evidence_from='text', excerpt='The White House',
        target=None, explanation='The source supports contextual review.', confidence='low', source_urls=[doc.url],
        claim_indices=[], intent_evidence=None, campaign_scope=None)
    data = fact.model_dump()
    data['content_harm']['findings'] = [finding]
    data['sources'].append(Source(url=doc.url, title='Previously audited source'))
    data['evidence_audit'].append(EvidenceAudit(url=doc.url, kind='page', retrieved_at='2026-11-01', content_sha256='a' * 64))
    fact = FactReview.model_validate(data)
    monkeypatch.setattr(terra, 'request_openai', lambda *a, **kw: (terra.Answers(claims=[row(1, 'c1s0')]), set()))
    result, metrics = terra.resolve_claims(body, fact, {1: EvidenceBundle(documents=[doc])}, cfg=cfg)
    assert result is fact and metrics['statuses'][1] == 'no_documents'


def test_absolute_no_problems_is_not_supported_by_limited_initial_checks(monkeypatch):
    body, fact, cfg, doc = setup()
    claims = list(fact.claims)
    claims[1] = claims[1].model_copy(update={'claim': 'The Army completed the detonation without problems.'})
    fact = fact.model_copy(update={'claims': claims})
    quote = 'Initial checks showed no secondary explosions or infrastructure damage.'
    doc = doc.model_copy(update={'text': quote})
    answer = terra.Answer(claim_index=1, verdict='supported', reason=None, source_id='c1s0', passage_id='c1s0p0',
        quote=quote, explanation='Initial checks found no secondary explosions; these checks do not cover every conceivable problem.')
    monkeypatch.setattr(terra, 'request_openai', lambda *a, **kw: (terra.Answers(claims=[answer]), set()))
    result, metrics = terra.resolve_claims(body, fact, {1: EvidenceBundle(documents=[doc])}, cfg=cfg)
    assert metrics['statuses'][1] == 'inconclusive' and metrics['reasons'][1] == 'insufficient_record'
    assert result.claims[1].verdict == 'unverifiable' and 'no problems of any kind' in result.claims[1].explanation
    assert result.claims[0] == fact.claims[0]


def test_different_cutter_class_does_not_dispute_first_of_its_kind(monkeypatch):
    body, fact, cfg, doc = setup()
    claims = list(fact.claims)
    claims[1] = claims[1].model_copy(update={'claim': 'The Arctic Security Cutters were the first ships of their kind bought in 40 years.'})
    fact = fact.model_copy(update={'claims': claims})
    prior = 'A 2019 contract funded the first new heavy Polar Security Cutter in over forty years.'
    doc = doc.model_copy(update={'text': prior})
    answer = terra.Answer(claim_index=1, verdict='disputed', reason=None, source_id='c1s0', passage_id='c1s0p0',
        quote=prior, explanation='A 2019 heavy Polar Security Cutter contract preceded the Arctic Security Cutters.')
    monkeypatch.setattr(terra, 'request_openai', lambda *a, **kw: (terra.Answers(claims=[answer]), set()))
    result, metrics = terra.resolve_claims(body, fact, {1: EvidenceBundle(documents=[doc])}, cfg=cfg)
    assert metrics['statuses'][1] == 'inconclusive' and result.claims[1].verdict == 'unverifiable'
    assert 'different class' in result.claims[1].explanation


def test_explicit_partial_scope_never_produces_a_conclusive_verdict(monkeypatch):
    body, fact, cfg, doc = setup()
    answer = row(1, 'c1s0').model_copy(update={'scope_assessment': 'partial'})
    monkeypatch.setattr(terra, 'request_openai', lambda *a, **kw: (terra.Answers(claims=[answer]), set()))
    result, metrics = terra.resolve_claims(body, fact, {1: EvidenceBundle(documents=[doc])}, cfg=cfg)
    assert metrics['statuses'][1] == 'inconclusive' and result.claims[1].verdict == 'unverifiable'
    assert 'scope_assessment' in terra.Answers.model_json_schema()['$defs']['Answer']['required']


def test_2031_tournament_title_cannot_repair_inadequate_2026_quote(monkeypatch):
    body, fact, cfg, doc = setup()
    claims = list(fact.claims)
    claims[1] = claims[1].model_copy(update={'claim': 'The 2031 FIFA Women’s World Cup will take place in the United States.'})
    fact = fact.model_copy(update={'claims': claims})
    wrong = 'similar to this summer’s men’s tournament that Mexico and Canada also hosted.'
    right = 'Matches for the 2031 Women’s World Cup will be played at 14 American stadiums, four Mexican stadiums, and one Costa Rican and one Jamaican stadium each.'
    doc = doc.model_copy(update={'title': '2031 Women’s World Cup United States', 'text': wrong + '\n' + right})
    def answer(quote):
        return terra.Answer(claim_index=1, verdict='supported', reason=None, source_id='c1s0', passage_id='c1s0p0',
                            quote=quote, explanation='The tournament includes games on American soil.')
    monkeypatch.setattr(terra, 'request_openai', lambda *a, **kw: (terra.Answers(claims=[answer(wrong)]), set()))
    result, metrics = terra.resolve_claims(body, fact, {1: EvidenceBundle(documents=[doc])}, cfg=cfg)
    assert metrics['statuses'][1] == 'inconclusive' and result.claims[1].verdict == 'unverifiable'
    assert 'claimed year' in result.claims[1].explanation
    monkeypatch.setattr(terra, 'request_openai', lambda *a, **kw: (terra.Answers(claims=[answer(right)]), set()))
    result, metrics = terra.resolve_claims(body, fact, {1: EvidenceBundle(documents=[doc])}, cfg=cfg)
    assert metrics['statuses'][1] == 'resolved' and result.evidence_quotes[-1].quote == right


def test_named_subject_cannot_be_replaced_by_similarly_named_person(monkeypatch):
    body, fact, cfg, doc = setup()
    claims = list(fact.claims)
    claims[1] = claims[1].model_copy(update={'claim': 'Alice Johnson was elected mayor.'})
    fact = fact.model_copy(update={'claims': claims})
    quote = 'Bob Johnson was elected mayor in the local election.'
    doc = doc.model_copy(update={'title': 'Alice Johnson candidate', 'text': quote})
    answer = terra.Answer(claim_index=1, verdict='supported', reason=None, source_id='c1s0', passage_id='c1s0p0',
                         quote=quote, explanation='Johnson was elected mayor.')
    monkeypatch.setattr(terra, 'request_openai', lambda *a, **kw: (terra.Answers(claims=[answer]), set()))
    result, metrics = terra.resolve_claims(body, fact, {1: EvidenceBundle(documents=[doc])}, cfg=cfg)
    assert metrics['statuses'][1] == 'inconclusive' and 'different named subject' in result.claims[1].explanation


def test_decisive_date_and_event_may_be_in_separate_citations():
    claim = 'The 2031 FIFA Women’s World Cup will take place in the United States.'
    assert terra._citation_gap(claim, 'supported', ['The 2031 Women’s World Cup will take place.',
                                                    'Matches will be played in American stadiums.']) is None
    assert terra._citation_gap(claim, 'supported', ['The 2031 World Cup will take place in the United States.']) is not None


def test_guard_permits_rounded_and_derived_quantities():
    assert terra._citation_gap('The candidate received about 6.4 million votes in Texas.', 'supported',
                               ['The Texas tally was 6,393,597 votes.']) is None
    assert terra._citation_gap('She served 12 years as attorney general.', 'supported',
                               ['She served as attorney general from 2011 to 2023.']) is None


def test_lexical_guard_distinguishes_us_pronoun_and_titles():
    assert terra._citation_gap('The 2031 tournament is in the U.S.', 'supported',
                               ['The 2031 tournament will be held near us.']) is not None
    assert terra._citation_gap('The 2031 tournament is in the U.S.', 'supported',
                               ['The 2031 tournament is in the US.']) is None
    assert terra._citation_gap('Rob Sand was elected governor.', 'supported',
                               ['Governor Sand won the election.']) is None
    assert terra._citation_gap('The 2031 women’s tournament is in the United States.', 'disputed',
                               ['The event is exclusively in Canada.']) is None


def test_citation_gap_gets_one_bounded_retry_with_available_passage(monkeypatch):
    body, fact, cfg, doc = setup()
    claims = list(fact.claims)
    claims[1] = claims[1].model_copy(update={'claim': 'The 2031 Women’s World Cup will take place in the United States.'})
    fact = fact.model_copy(update={'claims': claims})
    wrong = 'The men’s tournament was hosted in Mexico and Canada.'
    right = 'The 2031 Women’s World Cup will be played at American stadiums.'
    doc = doc.model_copy(update={'text': wrong + '\n' + right})
    calls = []
    def request(instructions, payload, images, model, **kwargs):
        calls.append(payload)
        quote = right if 'citation_feedback' in payload else wrong
        return terra.Answers(claims=[terra.Answer(claim_index=1, verdict='supported', reason=None,
            source_id='c1s0', passage_id='c1s0p0', quote=quote, explanation='The tournament has American matches.')]), set()
    monkeypatch.setattr(terra, 'request_openai', request)
    result, metrics = terra.resolve_claims(body, fact, {1: EvidenceBundle(documents=[doc])}, cfg=cfg)
    assert len(calls) == 2 and calls[1]['citation_feedback'][1]
    assert metrics['statuses'][1] == 'resolved' and result.evidence_quotes[-1].quote == right


@pytest.mark.parametrize('conflicts', [1, 4])
def test_protected_snapshot_is_hidden_and_alternate_document_remains_eligible(monkeypatch, conflicts):
    from app.review_models import EvidenceAudit, Source
    body, fact, cfg, doc = setup()
    fec = doc.model_copy(update={'url': 'https://fec.gov/official-results.pdf', 'title': 'FEC snapshot'})
    alternate = doc.model_copy(update={'url': 'https://archives.gov/certified-canvass', 'title': 'Certified canvass'})
    claims = list(fact.claims)
    claims[0] = claims[0].model_copy(update={'source_urls': [fec.url]})
    data = fact.model_dump()
    data.update(claims=claims, sources=[*fact.sources, Source(url=fec.url, title=fec.title)],
        evidence_audit=[EvidenceAudit(url=fec.url, kind='page', retrieved_at='2026-11-01', content_sha256='a' * 64)])
    fact = FactReview.model_validate(data)
    seen = []
    def request(instructions, payload, images, model, **kwargs):
        documents = payload['claims'][0]['documents']
        seen.extend(d['url'] for d in documents)
        assert [d['url'] for d in documents] == [alternate.url]
        source_id = documents[0]['source_id']
        return terra.Answers(claims=[row(1, source_id)]), set()
    monkeypatch.setattr(terra, 'request_openai', request)
    result, metrics = terra.resolve_claims(body, fact, {1: EvidenceBundle(documents=[fec] * conflicts + [alternate])}, cfg=cfg)
    assert metrics['statuses'][1] == 'resolved' and result.claims[1].source_urls == [alternate.url]
    assert result.claims[0] == fact.claims[0]
    assert next(a for a in result.evidence_audit if a.url == fec.url).content_sha256 == 'a' * 64
    assert fec.url not in seen
    assert metrics['documents_examined'][1] == [alternate.url]
