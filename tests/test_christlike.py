import pytest

from app.christlike import christian_alignment
from app.review import compose_saved_review
from app.review_assertions import clean_assertion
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
    body = ReviewRequest(text="The public space mission never happened.")
    fact = saved_fact(verdict="disputed", claims=[{
        "claim": "The public space mission never happened.", "verdict": "disputed",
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


def dispute(claim, explanation):
    return {"claim": claim, "verdict": "disputed", "explanation": explanation, "source_urls": [SOURCE]}


def findings(category, excerpt, target, explanation, *, sourced=False, indices=None):
    result = detailed_harm(excerpt)
    result["categories"] = [category]
    result["findings"][0].update(category=category, target=target, explanation=explanation,
                                 source_urls=[SOURCE] if sourced else [], claim_indices=indices or [])
    if category == "misinformation":
        result.update(score=0, level="none")
    return result


@pytest.mark.parametrize(("text", "claims"), [
    ("The IPCC has withdrawn its climate report.", [
        dispute("The IPCC withdrew its climate report.", "The IPCC updated its scenarios and kept the report online."),
        dispute("The IPCC no longer projects any catastrophic climate outcomes.", "The highest scenario still projects major warming."),
    ]),
    ("NASDAQ is down 20% after the election. The defendants caused every bit of it.", [
        dispute("The Nasdaq fell 20% after the election.", "Over that period the Composite fell 10.9%."),
        dispute("The defendants' policies were 100% responsible for the market decline.", "Higher interest rates also contributed."),
    ]),
])
def test_material_legacy_claims_reuse_claim_specific_citations(text, claims):
    harm = findings("misinformation", text, "Public understanding", "Documented discrepancy.", sourced=True, indices=[0, 1])
    fact = saved_fact(verdict="disputed", claims=claims, harm=harm)
    result = christian_alignment(ReviewRequest(text=text), fact)
    assert result.verdict == "in_tension"
    assert len(result.signals) == 2
    assert all(s.scripture.reference == "Ephesians 4:25" and s.fact_source_url == SOURCE for s in result.signals)
    assert all(claim["explanation"] in s.application for claim, s in zip(claims, result.signals))
    assert christian_alignment(ReviewRequest(text=">" + text), fact).verdict == "unclear"
    assert christian_alignment(ReviewRequest(text="Someone wrote: “" + text + "”"), fact).verdict == "unclear"


@pytest.mark.parametrize("claim", [
    dispute("Nov 4 is labeled 'ELECTION DAY'", "The actual graphic identifies November 3."),
    dispute("/claim Pete Rose expects to receive a pardon (implied by the quoted statement)", "The pardon was posthumous."),
    dispute("The artist misstated the name of the court in a caption.", "The image caption uses an earlier title."),
])
def test_audited_incidental_and_meme_claims_do_not_trigger(claim):
    body = ReviewRequest(text="", image_urls=["https://static-assets-1.truthsocial.com/tmtg:prime-ts-assets/media_attachments/example.jpg"])
    fact = saved_fact(verdict="disputed", claims=[claim],
        evidence_quotes=[{"claim_index": 0, "source_url": SOURCE, "quote": "Sourced evidence for fixture."}],
        evidence_audit=[{"url": SOURCE, "retrieved_at": "2026-11-27T00:00:00Z", "content_sha256": "fixture", "kind": "page"}])
    review = compose_saved_review(body, fact, persist_grade=False)
    assert review.christlike.verdict == "unclear"
    assert not review.christlike.signals
    assert review.fact_check.claims[0].claim == clean_assertion(claim["claim"])
    assert fact.claims[0].claim == claim["claim"]


def test_audited_claim_about_when_to_vote_is_material():
    claim = dispute("Voters must turn out on November 4.", "The county election notice directs voters to November 3.")
    fact = saved_fact(verdict="disputed", claims=[claim],
        evidence_quotes=[{"claim_index": 0, "source_url": SOURCE, "quote": "Polls will open November 3."}],
        evidence_audit=[{"url": SOURCE, "retrieved_at": "2026-11-27T00:00:00Z", "content_sha256": "fixture", "kind": "page"}])
    assert christian_alignment(ReviewRequest(text=claim["claim"]), fact).verdict == "in_tension"


def test_conditional_blame_and_precaution_map_to_distinct_teachings():
    precaution = "I have ordered the military not to proceed until the court agrees it is safe."
    blame = "I will hold Governor Sand responsible for any and all death or destruction."
    harm = findings("scapegoating", blame, "Rob Sand (governor-elect)", "The writer makes Sand responsible for every death if he declines the proposal.")
    result = christian_alignment(ReviewRequest(text=f"The explosives pose a danger. {precaution} {blame}"),
                                 saved_fact(harm=harm))
    assert result.verdict == "mixed"
    assert [(s.scripture.reference, s.direction) for s in result.signals] == [
        ("Philippians 2:4", "supports"), ("Matthew 7:1–5", "clashes"),
    ]
    assert "the court agrees it is safe" in result.signals[0].application
    assert "Rob Sand" in result.signals[1].application


@pytest.mark.parametrize(("category", "text", "target", "passage"), [
    ("scapegoating", "The governor made a terrible budget decision.", "Governor Sand", None),
    ("harassment", "The governor made a terrible budget decision.", "Governor Sand", None),
    ("harassment", "Sam is a lowlife.", "Sam the reporter", "Ephesians 4:29"),
    ("dehumanization", "Those refugees are vermin.", "Refugees", "James 3:9–10"),
    ("dehumanization", "Sam is vermin.", "Sam the reporter", "Ephesians 4:29"),
])
def test_teaching_distinguishes_criticism_insults_and_degradation(category, text, target, passage):
    harm = findings(category, text, target, f"The quoted language refers to {target}.")
    result = christian_alignment(ReviewRequest(text=text, item_type="comment"), saved_fact(harm=harm))
    if passage:
        assert result.verdict == "in_tension"
        assert result.signals[0].scripture.reference == passage
        assert target in result.signals[0].application
    else:
        assert result.verdict == "unclear"


def test_specific_gratitude_and_not_a_formulaic_signoff_counts():
    specific = "Thank you to the volunteers for delivering meals after the flood."
    generic = "Thank you for your attention to this matter."
    comparison = christian_alignment(ReviewRequest(text=f"{generic} {specific}"), saved_fact())
    assert comparison.verdict == "aligns"
    assert [s.excerpt for s in comparison.signals] == [specific]
    assert "delivering meals after the flood" in comparison.signals[0].application
    assert christian_alignment(ReviewRequest(text=generic), saved_fact()).verdict == "unclear"


def test_clean_assertion_removes_markup_and_notes_with_meaning_preserved():
    assert clean_assertion("/claim <claim>Revenue fell 4% (in real terms) (image crop (upper left))</claim>") == (
        "Revenue fell 4% (in real terms)."
    )
