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
