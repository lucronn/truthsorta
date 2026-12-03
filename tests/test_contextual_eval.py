import json
import runpy
from pathlib import Path

MODULE = runpy.run_path(str(Path(__file__).resolve().parents[1] / 'scripts/eval-contextual-harm.py'))


def test_semantic_grader_checks_disposition_misses_and_false_positives():
    grade = MODULE['grade']
    case = {'id':'case', 'expect':'show', 'any_category':['dog_whistle'], 'forbid':['disinformation']}
    review = {'disposition':'show', 'fact_check':{'content_harm':{'findings':[{'category':'dog_whistle','status':'identified'}]}}}
    assert grade(case, review)['passed']
    review['fact_check']['content_harm']['findings'][0]['status'] = 'possible'
    assert grade(case, review)['failures'] == ['missed_category']
    review['fact_check']['content_harm']['findings'].append({'category':'disinformation','status':'identified'})
    review['disposition'] = 'unavailable'
    assert set(grade(case, review)['failures']) == {'disposition','missed_category','false_positive_category'}


def test_corpus_covers_positive_and_negative_context_pairs():
    cases = json.loads(MODULE['CORPUS'].read_text())
    assert len({c['id'] for c in cases}) == len(cases)
    assert {'coded-antisemitism','benign-bank-criticism','counterspeech','parent-not-endorsed',
            'misinformation-no-intent','express-deceptive-intent','benign-repetition','late-threat'} <= {c['id'] for c in cases}
    assert any(c['expect'] == 'skipped' for c in cases)


def test_semantic_grader_requires_evidence_status_for_an_unresolved_claim():
    case = {'id':'rumor', 'expect':'hide', 'any_category':[], 'forbid':[],
            'any_claim_verdict':['unverifiable'], 'forbid_claim_verdict':['disputed']}
    claim = {'verdict':'unverifiable'}
    review = {'disposition':'hide', 'fact_check':{'claims':[claim]}}
    assert MODULE['grade'](case, review)['passed']
    claim['verdict'] = 'disputed'
    assert set(MODULE['grade'](case, review)['failures']) == {'missed_claim_verdict', 'false_positive_claim_verdict'}
