from concurrent.futures import ThreadPoolExecutor

import pytest

from app import review
from app.cache import ResultCache
from app.harm_composition import compose_harm, composed_harm, composition_key, speaker_context
from app.review_models import FactReview, ReviewRequest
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


def test_role_does_not_make_benign_or_unknown_content_harmful():
    for verdict in ["opinion", "supported", "unverifiable"]:
        value = compose_harm(content(0, "none"), fact(verdict), speaker_context(president()))
        assert value.harm.score == value.composition.authority_adjustment == 0
        assert value.composition.evidence_status == ("gaps" if verdict == "unverifiable" else "complete")


def test_uncertain_and_partial_coverage_survive_regrade():
    evidence = fact("mixed", ["mixed", "unverifiable"])
    evidence.content_harm.limitations = ["Additional claims were not checked in this review."]
    result = compose_harm(content(0, "none"), evidence, speaker_context(president()))
    assert result.harm.score == 15
    assert result.composition.uncertain_claim_indices == [1]
    assert result.composition.evidence_status == "gaps"
    assert "incomplete coverage" in result.composition.evidence_note
    assert evidence.claims[1].verdict == "unverifiable"


def test_quantity_and_office_alone_cannot_establish_critical_harm():
    result = compose_harm(content(15, "low"), fact("disputed", ["disputed"] * 8), speaker_context(president()))
    assert result.harm.score == 69 and result.harm.level == "high"
    assert result.composition.ceiling_applied
    severe = compose_harm(content(75, "critical"), fact("disputed"), speaker_context(president()))
    assert severe.harm.score == 100 and severe.harm.level == "critical"


def test_cached_only_regrade_preserves_evidence_and_never_calls_provider(monkeypatch):
    body = president()
    evidence = fact("mixed", ["mixed"] * 4)
    store = ResultCache(get_settings().cache_path)
    key = review.review_key(body)
    claim = store.claim_many([key])[key]
    assert store.complete(claim, evidence, "sourced-review")
    original = store.read_many([key], FactReview, "sourced-review")[key]
    def forbidden(*args, **kwargs):
        raise AssertionError("A regrade must not analyze anything again")
    monkeypatch.setattr(review, "_provider_review", forbidden)
    monkeypatch.setattr(review, "score_text_heuristic", forbidden)
    request = body.model_copy(update={"regrade_only": True, "use_cache": False})
    first = review.review_item(request)
    again = review.review_item(request)
    assert first.harm.score == 47  # Existing direct-content score + cumulative risk.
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
