from app.christlike import christlike_meter
from app.review import compose_saved_review
from app.review_models import FactReview, ReviewRequest
from app.review_registry import ReviewRegistry, input_key
from test_reader import detailed_harm, fact_content


def saved_fact(*, harm=None):
    return FactReview(**fact_content(content_harm=harm or detailed_harm(score=0)), provider="mercury",
                      model="mercury-3", checked_at="2026-11-27T00:00:00Z",
                      verification_method="web_sources", sources_checked=True,
                      images_included=0, latency_ms=10)


def test_meter_uses_saved_content_without_replacing_its_review():
    store = ReviewRegistry()
    body = ReviewRequest(item_id="111", text="I was wrong. We should forgive our enemies. Please feed the hungry. "
                       "We should comfort people who are hurting. Please feed the hungry.")
    store.observe([body])
    key = input_key(body)
    fact = saved_fact()
    assert store.complete(store.claim_many([key])[key], fact, "sourced-review")
    store.remember(body, key)

    result = compose_saved_review(body, fact, persist_grade=False)
    assert result.christlike.score == 100
    assert {s.trait for s in result.christlike.signals} == {"compassion", "humility", "mercy", "care_for_vulnerable"}
    assert len(result.christlike.signals) == 4
    assert all(s.excerpt in body.text and s.direction == "supports" for s in result.christlike.signals)
    assert store.lookup(body)[1].value == fact
    assert result.fact_check.claims == fact.claims


def test_meter_scores_mixed_evidence_and_ignores_possible_findings():
    body = ReviewRequest(text="We should forgive our enemies. We should take revenge. They are vermin.")
    harm = detailed_harm("They are vermin.")
    harm["findings"].append({**harm["findings"][0], "category": "credible_threat_language", "status": "possible"})
    fact = saved_fact(harm=harm)
    meter = christlike_meter(body, fact)
    assert meter.score == 38
    assert [(signal.trait, signal.direction) for signal in meter.signals] == [
        ("mercy", "supports"), ("mercy", "clashes"), ("compassion", "clashes"),
    ]


def test_meter_does_not_read_identity_parent_quotes_questions_or_missing_evidence_as_signals():
    body = ReviewRequest(text='Christian here. "We should forgive our enemies." We should feed the hungry? '
                              'We should feed the hungry but I will not do it.',
                         context="Parent post: Please feed the hungry.")
    meter = christlike_meter(body, saved_fact())
    assert meter.score is None and not meter.signals
