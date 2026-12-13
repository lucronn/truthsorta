from concurrent.futures import ThreadPoolExecutor

import pytest

from app import review
from conftest import seed_historical_result
from app.cache import ResultCache
from app.harm_composition import compose_harm, composed_harm, composition_key, speaker_context
from app.review_models import ClaimResearch, FactReview, ReviewRequest
from app.settings import get_settings
from test_harm_composition import content, fact


def president(**kwargs):
    return ReviewRequest(text="Current reading", context="Author: @realDonaldTrump. Posted: 2026-11-26T07:00:00Z. ", **kwargs)


def test_presidential_claim_accumulation_is_explicit_and_bounded():
    value = compose_harm(content(0, "none"), fact("mixed", ["mixed"] * 4), speaker_context(president()))
    assert value.harm.score == 29 and value.harm.level == "medium"
    assert value.composition.factuality_risk == 19
    assert value.composition.authority_adjustment == 10
    assert [c.weight for c in value.composition.contributions] == [1, .5, .25, .125]
    assert "actual exposure is not measured" in value.composition.speaker.potential_reach


def test_duplicate_normalized_claims_do_not_stack():
    evidence = fact("mixed", ["mixed", "mixed", "disputed"])
    for claim, text in zip(evidence.claims, ["Same CLAIM.", "same claim!", "Same claim"]):
        claim.claim = text
    value = compose_harm(content(0, "none"), evidence)
    assert value.harm.score == 20 and value.composition.claim_indices == [2]


@pytest.mark.parametrize("context,item_type", [
    ("Author: @ordinary. Posted: 2026-11-26T07:00:00Z. Parent post: Author: @realDonaldTrump. Posted: 2026-11-26T07:00:00Z. ", "comment"),
    ("Author: @realDonaldTrump. Posted: 2026-11-26T07:00:00Z. ", "comment"),
    ("Parent post: Author: @realDonaldTrump. Posted: 2026-11-26T07:00:00Z. ", "post"),
    ("Author: @realDonaldTrump. Posted: 2024-11-26T07:00:00Z. ", "post"),
    ("Author: @realDonaldTrump. Posted: 2030-11-26T07:00:00Z. ", "post"),
    ("Author: @realDonaldTrump. Posted: invalid. ", "post"),
    ("Author: @realDonaldTrump. Posted: 2026-11-26T07:00:00. ", "post"),
])
def test_authority_requires_qualifying_own_attribution_and_date(context, item_type):
    context = speaker_context(ReviewRequest(text="x", context=context, item_type=item_type))
    assert context.role == "ordinary_or_unknown" and context.uplift == 0


def test_role_does_not_make_benign_content_harmful():
    for verdict in ["opinion", "supported"]:
        value = compose_harm(content(0, "none"), fact(verdict), speaker_context(president()))
        assert value.harm.score == value.composition.authority_adjustment == 0
        assert value.composition.evidence_status == "complete"


def test_uncertain_and_partial_coverage_survive_regrade():
    evidence = fact("mixed", ["mixed", "unverifiable"])
    evidence.content_harm.limitations = ["Additional claims were not checked in this review."]
    result = compose_harm(content(0, "none"), evidence, speaker_context(president()))
    assert result.harm.score == 20
    assert result.composition.uncertain_claim_indices == [1]
    assert result.composition.evidence_status == "gaps"
    assert "incomplete coverage" in result.composition.evidence_note
    assert evidence.claims[1].verdict == "unverifiable"


@pytest.mark.parametrize("case, status, sources, label, points", [
    ("president", "inconclusive", 2, "lie", 20),
    ("president", "inconclusive", 0, "unsupported", 5),
    ("president", "incomplete", 1, "unsupported", 5),
    ("reply", "inconclusive", 2, "unsupported", 10),
    ("forecast", "inconclusive", 2, "unsupported", 10),
    ("rejection", "inconclusive", 2, "unsupported", 10),
])
def test_editorial_rating_requires_own_assertion_and_completed_research(case, status, sources, label, points):
    text = "The bridge will open tomorrow." if case == "forecast" else "The bridge opened on Friday."
    body = ReviewRequest(item_id="643", text=f'“{text}” I reject that claim.' if case == "rejection" else text,
                         context="Author: @realDonaldTrump. Posted: 2026-12-01T12:00:00Z. ",
                         item_type="comment" if case == "reply" else "post")
    evidence = fact("unverifiable")
    evidence.claims[0].claim = text
    evidence.claim_research = [ClaimResearch(claim_index=0, query="Bridge opening", status=status, sources_reviewed=sources)]
    rated = review.compose_saved_review(body, evidence, persist_grade=False)
    assert rated.publishable
    assert rated.harm_composition.claim_risks[0].model_dump() == {
        "claim_index": 0, "editorial_label": label, "points": points,
    }
    assert rated.harm_composition.factuality_risk == points
    assert rated.fact_check.claims[0].verdict == "unverifiable"
    assert rated.fact_check.claim_research[0].status == status
    assert bool(rated.fact_check.pending_research()) == (status == "incomplete")


def test_duplicate_unsupported_claims_receive_individual_scores_and_one_weight():
    evidence = fact("unverifiable", ["unverifiable"] * 2)
    evidence.claims[1].claim = evidence.claims[0].claim.upper()
    grade = compose_harm(content(), evidence).composition
    assert [r.points for r in grade.claim_risks] == [5, 5]
    assert grade.factuality_risk == 5 and grade.claim_indices == [0]


@pytest.mark.parametrize("score, level, combined, authority, ceiling_applied", [
    (40, "medium", 90, 30, False),
    (55, "high", 100, 25, True),
    (75, "critical", 100, 5, True),
])
def test_presidential_combined_harm_uses_full_scale(score, level, combined, authority, ceiling_applied):
    result = compose_harm(content(score, level), fact("disputed"), speaker_context(president()))
    assert result.harm.score == combined and result.harm.level == "critical"
    assert result.composition.content_score == score
    assert result.composition.factuality_adjustment == 20
    assert result.composition.authority_adjustment == authority
    assert result.composition.severity_ceiling == 100
    assert result.composition.ceiling_applied == ceiling_applied
    if ceiling_applied:
        before_limit = score + 20 + result.composition.authority_risk
        assert f"total {before_limit} before the 100-point limit" in result.composition.explanation


def test_cached_only_regrade_preserves_evidence_and_never_calls_provider(monkeypatch):
    body = president()
    evidence = fact("mixed", ["mixed"] * 4)
    evidence.content_harm = evidence.content_harm.model_copy(update={"score": 40, "level": "medium"})
    store = ResultCache(get_settings().cache_path)
    key = review.review_key(body)
    claim = store.claim_many([key])[key]
    assert seed_historical_result(store, claim, evidence, "sourced-review")
    original = store.read_many([key], FactReview, "sourced-review")[key]
    def forbidden(*args, **kwargs):
        raise AssertionError("A regrade must not analyze anything again")
    monkeypatch.setattr(review, "_provider_review", forbidden)
    monkeypatch.setattr(review, "score_text_heuristic", forbidden)
    request = body.model_copy(update={"regrade_only": True, "use_cache": False})
    first = review.review_item(request)
    again = review.review_item(request)
    assert first.harm.score == 89 and first.harm.level == "critical"
    assert first.content_harm.score == 40 and first.content_harm.level == "medium"
    assert again.harm.cached and again.fact_check.cached
    assert first.fact_check.checked_at == evidence.checked_at
    current = store.read_many([key], FactReview, "sourced-review")[key]
    assert current == original
    assert review.review_key(request) == key


def test_cached_only_miss_is_explicit_and_does_no_analysis(monkeypatch):
    def forbidden(*args, **kwargs):
        raise AssertionError("Unexpected analysis on cache miss")
    monkeypatch.setattr(review, "_provider_review", forbidden)
    monkeypatch.setattr(review, "score_text_heuristic", forbidden)
    result = review.review_item(ReviewRequest(text="not saved", regrade_only=True))
    assert result.error_code == "cached_review_missing"
    assert result.disposition == "unavailable" and result.harm is None


def test_authority_changes_only_derived_identity():
    evidence, base = fact(), content()
    assert composition_key(base, evidence) != composition_key(base, evidence, speaker_context(president()))
