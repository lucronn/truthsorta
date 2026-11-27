from app.christlike import christian_alignment
from app.review import compose_saved_review
from app.review_models import FactReview, ReviewRequest
from app.review_registry import ReviewRegistry, input_key
from test_reader import SOURCE, detailed_harm, fact_content


def saved_fact(*, harm=None, **fields):
    return FactReview(**fact_content(content_harm=harm or detailed_harm(score=0), **fields), provider="mercury",
                      model="mercury-3", checked_at="2026-11-27T00:00:00Z",
                      verification_method="web_sources", sources_checked=True,
                      images_included=0, latency_ms=10)


def test_christian_alignment_uses_saved_evidence_and_has_no_number():
    store = ReviewRegistry()
    body = ReviewRequest(item_id="111", text="I was wrong. We should forgive our enemies. Please feed the hungry. "
                       "We should comfort people who are hurting. Please feed the hungry.")
    store.observe([body])
    key = input_key(body)
    fact = saved_fact()
    assert store.complete(store.claim_many([key])[key], fact, "sourced-review")
    store.remember(body, key)

    result = compose_saved_review(body, fact, persist_grade=False)
    comparison = result.christlike
    assert comparison.verdict == "aligns"
    assert "score" not in comparison.model_dump()
    assert [s.scripture.reference for s in comparison.signals] == [
        "Luke 18:9–14", "Luke 6:27–28, 36–37", "Matthew 25:35–40", "Luke 10:33–37",
    ]
    assert all(s.excerpt in body.text and s.direction == "supports" for s in comparison.signals)
    assert store.lookup(body)[1].value == fact
    assert result.fact_check.claims == fact.claims


def test_christian_alignment_keeps_mixed_evidence_with_specific_counters():
    body = ReviewRequest(text="We should forgive our enemies. We should take revenge. They are vermin.")
    harm = detailed_harm("They are vermin.")
    harm["categories"] = ["dehumanization"]
    harm["findings"][0]["category"] = "dehumanization"
    harm["findings"].append({**harm["findings"][0], "category": "credible_threat_language", "status": "possible"})
    comparison = christian_alignment(body, saved_fact(harm=harm))
    assert comparison.verdict == "mixed"
    assert [(s.behavior, s.direction) for s in comparison.signals] == [
        ("Choosing mercy", "supports"), ("Calling for retaliation", "clashes"), ("Degrading people or groups", "clashes"),
    ]
    assert comparison.signals[1].scripture.reference.startswith("Luke 6:")
    assert "refusing retaliation" in comparison.signals[1].application
    assert comparison.signals[2].scripture.reference == "James 3:9–10"
    assert "dignity" in comparison.signals[2].application


def test_christian_alignment_ignores_identity_parent_quotes_and_questions():
    body = ReviewRequest(text='Christian here. "We should forgive our enemies." We should feed the hungry? '
                              'We should feed the hungry but I will not do it.',
                         context="Parent post: Please feed the hungry.")
    comparison = christian_alignment(body, saved_fact())
    assert comparison.verdict == "unclear" and not comparison.signals


def test_truthfulness_comparison_requires_audited_claim_specific_evidence():
    body = ReviewRequest(text="The mission never happened.")
    fact = saved_fact(verdict="disputed", claims=[{
        "claim": "The mission never happened.", "verdict": "disputed",
        "explanation": "The public mission record shows it occurred.", "source_urls": [SOURCE],
    }])
    assert christian_alignment(body, fact).verdict == "unclear"
    upgraded = FactReview.model_validate({
        **fact.model_dump(),
        "evidence_quotes": [{"claim_index": 0, "source_url": SOURCE, "quote": "The mission took place in 1969."}],
        "evidence_audit": [{"url": SOURCE, "retrieved_at": "2026-11-27T00:00:00Z", "content_sha256": "fixture", "kind": "page"}],
    })
    result = christian_alignment(body, upgraded)
    assert result.verdict == "in_tension"
    assert result.signals[0].source == "reviewed_claim"
    assert result.signals[0].scripture.reference == "Ephesians 4:25"
    assert result.signals[0].fact_source_url == SOURCE
    for verdict in ("mixed", "unverifiable"):
        claim = upgraded.claims[0].model_copy(update={"verdict": verdict})
        checked = upgraded.model_copy(update={"claims": [claim], "verdict": verdict})
        assert christian_alignment(body, checked).verdict == "unclear"
