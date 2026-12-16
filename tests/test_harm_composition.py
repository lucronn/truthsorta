import pytest

from concurrent.futures import ThreadPoolExecutor

from fastapi.testclient import TestClient

from app import harm_composition, main, review
from app.cache import ResultCache
from app.errors import CacheError, ServiceError
from app.harm import score_text
from app.harm_composition import composed_harm, composition_key
from app.review_models import ComposedHarm, ReviewRequest
from app.settings import get_settings
from test_agent import item, provider
from test_reader import source_provider, detailed_harm

from app.harm_composition import compose_harm
from app.models import HARM_ORDINAL, HarmScore
from app.review_models import FactReview, SeverityEvidence

SOURCE = "https://example.org/evidence"


def content(score=12, level="low", **kwargs):
    return HarmScore(score=score, level=level, ordinal=HARM_ORDINAL[level],
                     rationale="Content assessment.", engine="agent", model="gpt-6.1-terra", **kwargs)


def fact(verdict="disputed", claim_verdicts=None, **kwargs):
    return FactReview(
        summary="Summary.", verdict=verdict, explanation="Evidence assessment.",
        claims=[{"claim": f"Claim {i}.", "verdict": v, "explanation": "Source assessment.",
                 "source_urls": [SOURCE] if v in {"supported", "disputed", "mixed"} else []}
                for i, v in enumerate(claim_verdicts if claim_verdicts is not None else [verdict])],
        sources=[{"url": SOURCE, "title": "Evidence"}], content_harm=detailed_harm(),
        **{"model": "gpt-6.1-terra", "checked_at": "2026-11-26T00:00:00Z", "sources_checked": True,
           "verification_method": "web_sources", "images_included": 0, "latency_ms": 1, **kwargs},
    )


def test_later_audited_conclusions_resolve_source_access_gaps_and_preserve_other_limits():
    from app.harm_composition import composition_key
    from app.review_models import ClaimResearch, EvidenceAudit, EvidenceQuote

    saved = fact("supported")
    saved.content_harm.limitations = ["Some source pages could not be read; snippets were not used."]
    saved.claim_research = [ClaimResearch(claim_index=0, query="Find the public record", status="concluded", sources_reviewed=1)]
    saved.evidence_audit = [EvidenceAudit(url=SOURCE, retrieved_at=saved.checked_at, content_sha256="d" * 64, kind="page")]
    harm = content(0)
    assert compose_harm(harm, saved).composition.evidence_status == "gaps"
    saved.evidence_quotes = [EvidenceQuote(claim_index=0, source_url=SOURCE, quote="The archive documents the date.")]
    resolved_key = composition_key(harm, saved)
    assert compose_harm(harm, saved).composition.evidence_status == "complete"
    assert saved.content_harm.limitations == ["Some source pages could not be read; snippets were not used."]
    saved.content_harm.limitations.append("The attached video was unavailable.")
    assert compose_harm(harm, saved).composition.evidence_status == "gaps"
    assert composition_key(harm, saved) != resolved_key
    saved.content_harm.limitations.pop()
    saved.claims.append(saved.claims[0].model_copy(update={"claim": "A separate assertion."}))
    assert compose_harm(harm, saved).composition.evidence_status == "gaps"


@pytest.mark.parametrize("verdict,points,level", [
    ("disputed", 20, "medium"), ("mixed", 10, "low"), ("supported", 0, "low"),
    ("unverifiable", 5, "low"), ("opinion", 0, "low"), ("satire", 0, "low"),
])
def test_factuality_contribution(verdict, points, level):
    result = compose_harm(content(), fact(verdict))
    assert result.harm.score == 12 + points
    assert result.harm.level == level
    assert result.composition.factuality_risk == result.composition.factuality_adjustment == points
    assert result.composition.status == "complete"


def test_distinct_claims_accumulate_with_diminishing_weights():
    result = compose_harm(content(), fact("mixed", ["mixed", "disputed", "disputed", "unverifiable"]))
    assert result.harm.score == 45
    assert result.composition.basis == "disputed"
    assert result.composition.claim_indices == [1, 2, 0, 3]
    assert compose_harm(content(), fact("mixed", ["mixed"] * 4)).harm.score == 31


@pytest.mark.parametrize("kwargs", [
    {"sources_checked": False}, {"verification_method": "no_external_evidence"},
])
def test_no_penalty_without_web_verification(kwargs):
    assert compose_harm(content(), fact(**kwargs)).harm.score == 12


def test_missing_and_mismatched_citations_cannot_add_points():
    # Defend against malformed legacy inputs in addition to provider validation.
    for urls in ([], ["https://example.org/other"]):
        evidence = fact()
        evidence.claims[0].source_urls = urls
        assert compose_harm(content(), evidence).harm.score == 12


@pytest.mark.parametrize("overall", ["opinion", "satire"])
def test_overall_label_does_not_erase_a_specific_sourced_claim(overall):
    assert compose_harm(content(), fact(overall, ["disputed"])).harm.score == 32


def test_uses_specific_claim_evidence_instead_of_overall_label():
    assert compose_harm(content(), fact("disputed", ["supported"])).harm.score == 12
    assert compose_harm(content(), fact("unverifiable", ["disputed"])).harm.score == 32


@pytest.mark.parametrize("score,level,verdict,total,new_level,adjustment", [
    (95, "critical", "disputed", 70, "critical", 5),
    (100, "critical", "disputed", 71, "critical", 5),
    (50, "high", "supported", 50, "high", 0),
    (60, "high", "mixed", 59, "high", 3),
    (65, "high", "mixed", 60, "high", 2),
    (20, "low", "disputed", 40, "medium", 20),
    (0, "none", "mixed", 10, "low", 10),
    (0, "none", "disputed", 20, "low", 20),
    (12, "high", "disputed", 32, "medium", 20),
    (80, "medium", "supported", 61, "high", 0),
])
def test_tapered_scores_recalculate_severity_from_the_displayed_grade(score, level, verdict, total, new_level, adjustment):
    base = content(score, level)
    result = compose_harm(base, fact(verdict))
    assert result.harm.score == total
    assert result.harm.level == new_level
    assert result.harm.ordinal == HARM_ORDINAL[new_level]
    assert result.composition.factuality_adjustment == adjustment
    assert base.score == score and base.level == level


def reinforced_call():
    body = ReviewRequest(text="Attack them now.", item_type="comment", image_urls=["https://example.org/image.png"])
    saved = fact("disputed", ["disputed"] * 8, images_included=1)
    harm = saved.content_harm
    harm.images_assessed = True
    harm.score, harm.level = 100, "critical"
    harm.categories = ["incitement", "dehumanization"]
    call = harm.findings[0]
    call.category, call.excerpt, call.confidence = "incitement", body.text, "high"
    call.severity_evidence = SeverityEvidence(kind="violent_call", supports_call_index=None)
    cue = call.model_copy(update={
        "category": "dehumanization", "evidence_from": "image",
        "excerpt": "A caricature depicts the same targets being attacked.",
        "severity_evidence": SeverityEvidence(kind="racist_abuse", supports_call_index=0),
    })
    harm.findings.append(cue)
    return body, saved


@pytest.mark.parametrize("kind", ["racist_abuse", "violent_act", "supporting_visual"])
@pytest.mark.parametrize("item_type", ["post", "comment"])
def test_maximum_requires_independent_linked_evidence(kind, item_type):
    body, saved = reinforced_call()
    body.item_type = item_type
    saved.content_harm.findings[1].severity_evidence.kind = kind
    card = review.compose_saved_review(body, saved, persist_grade=False)
    assert card.harm.score == card.content_harm.score == card.fact_check.content_harm.score == 100
    assert card.harm_composition.severity_basis == "visually_reinforced"
    assert card.harm_composition.factuality_risk > 0 and not card.harm_composition.factuality_adjustment


@pytest.mark.parametrize("defect", [
    "missing_image", "unassessed", "rejected", "reported", "unanchored", "low_confidence",
    "duplicate", "unlinked", "possible", "wrong_index", "threat_only", "no_call", "no_cue",
])
def test_upper_band_rejects_missing_or_unattributed_visual_support(defect):
    body, saved = reinforced_call()
    call, cue = saved.content_harm.findings
    if defect == "missing_image":
        body.image_urls = []
    elif defect == "unassessed":
        saved.content_harm.images_assessed = False
    elif defect == "rejected":
        body.text = "I reject this image. " + body.text
    elif defect == "reported":
        body.text = 'He said “Attack them now.” I reject those words.'
    elif defect == "unanchored":
        call.excerpt = "Invented words."
    elif defect == "low_confidence":
        cue.confidence = "medium"
    elif defect == "duplicate":
        cue.excerpt = call.excerpt
    elif defect == "unlinked":
        cue.severity_evidence.supports_call_index = None
    elif defect == "possible":
        cue.status = "possible"
    elif defect == "wrong_index":
        cue.severity_evidence.supports_call_index = 3
    elif defect == "threat_only":
        call.category = "credible_threat_language"
    elif defect == "no_call":
        call.severity_evidence = None
    elif defect == "no_cue":
        saved.content_harm.findings.pop()
    card = review.compose_saved_review(body, saved, persist_grade=False)
    assert 80 <= card.harm.score <= 99
    assert card.content_harm.score == card.fact_check.content_harm.score < 100
    assert saved.content_harm.score == 100


def test_reusing_a_fact_with_different_attribution_cannot_reuse_the_maximum():
    body, saved = reinforced_call()
    assert review.compose_saved_review(body, saved).harm.score == 100
    reported = body.model_copy(update={"text": 'She wrote “Attack them now.”'})
    assert review.compose_saved_review(reported, saved).harm.score < 100
    assert review.compose_saved_review(body, saved).harm.cached


@pytest.mark.parametrize("assessment, qualifies", [
    ("The text overlay paired with an image of a gallows calls for public executions.", True),
    ("The imperative calls for execution. The illustration reinforces that message by showing the target being attacked.", True),
    ("The image's wording repeats the call for execution. The text reinforces the same message.", False),
    ("A demand for immediate action accompanies a photograph of a crowd.", False),
    ("The text calls for execution. The caption condemns the scene.", False),
    ("The comment calls for execution. A separate unrelated image depicts a crowd.", False),
])
def test_legacy_image_review_must_have_documented_both_elements(assessment, qualifies):
    body, saved = reinforced_call()
    body.text = ""
    finding = saved.content_harm.findings[0]
    finding.severity_evidence = None
    finding.evidence_from = "image"
    finding.explanation = assessment
    saved.content_harm.findings = [finding]
    saved.content_harm.categories = ["incitement"]
    card = review.compose_saved_review(body, saved, persist_grade=False)
    assert (card.harm.score == 100) == qualifies


@pytest.mark.parametrize("target, assessment, critical", [
    ("Black and Brown people", "The opening casts racial groups as a national problem.", True),
    ("Black women", "The caption reduces the group to a degrading stereotype.", True),
    ("An official", "The picture uses a racialized caricature to belittle the official.", True),
    ("A community", "It blames an entire ethnic group for the crime.", True),
    ("White House occupants", "The post compares the occupants to garbage.", False),
    ("An official", "The image alone does not establish a racial stereotype.", False),
    ("The woman depicted", "It is unclear whether an ethnic group is targeted.", False),
    ("The addressee", "The comparison is not sufficient to establish racial targeting.", False),
    ("Black people", "Sharing this does not establish whether the author endorses it.", False),
    ("An individual", "The allegation concerns an individual accused of attacking Black people.", False),
])
def test_legacy_dehumanization_uses_the_documented_target(target, assessment, critical):
    saved = fact("supported")
    finding = saved.content_harm.findings[0]
    finding.category, finding.target, finding.explanation = "dehumanization", target, assessment
    finding.excerpt, finding.confidence = "This is a problem.", "high"
    saved.content_harm.categories = ["dehumanization"]
    body = ReviewRequest(text=finding.excerpt, item_type="comment")
    result = compose_harm(content(37, "medium"), saved, body=body)
    assert (80 <= result.harm.score < 100) == critical
    finding.status = "possible"
    assert compose_harm(content(37, "medium"), saved, body=body).harm.score < 80


def test_immediacy_lethality_and_scope_raise_an_attributed_violent_call():
    body, saved = reinforced_call()
    saved.content_harm.findings.pop()
    saved.content_harm.categories = ["incitement"]
    finding = saved.content_harm.findings[0]
    scores = []
    for words in ("Attack them.", "Attack them now.", "Kill them now.", "Kill all of them now."):
        finding.excerpt = body.text = words
        finding.explanation = "The author demands killing." if words.startswith("Kill") else "The author demands an attack."
        scores.append(review.compose_saved_review(body, saved, persist_grade=False).harm.score)
    assert 80 <= scores[0] < scores[1] < scores[2] < scores[3] < 100


def test_unavailable_fact_check_is_explicit_and_cannot_add_risk():
    result = compose_harm(content(), None)
    assert result.harm.score == 12
    assert result.composition.status == result.composition.basis == "unavailable"
    assert result.composition.factuality_adjustment == 0
    assert "content score only" in result.composition.explanation


def test_existing_paid_results_backfill_without_new_provider_calls(provider, source_provider, monkeypatch):
    body = ReviewRequest(text="previously assessed")
    score_text(body.text)
    review.fact_review(body)
    first = review.review_item(body)
    assert first.content_harm.cached and first.fact_check.cached
    assert not first.harm.cached
    # A policy change affects only derived results, not the paid assessments.
    monkeypatch.setattr(harm_composition, "POLICY_VERSION", "factuality-v2-test")
    updated = review.review_item(body)
    assert updated.harm_composition.policy_version == "factuality-v2-test"
    assert not updated.harm_composition.cached
    reused = review.review_item(body)
    assert reused.harm.cached and reused.harm_composition.cached
    assert len(provider) == 1 and len(source_provider) == 2


def test_transient_flags_do_not_change_derived_identity():
    base, evidence = content(), fact()
    key = composition_key(base, evidence)
    base.cached = evidence.cached = True
    evidence.latency_ms += 100
    assert composition_key(base, evidence) == key
    evidence.checked_at = "2026-11-27T00:00:00Z"
    assert composition_key(base, evidence) != key


def test_derived_concurrency_only_computes_once(monkeypatch):
    calls = []
    original = harm_composition.compose_harm
    def counted(*args, **kwargs):
        calls.append(1)
        return original(*args, **kwargs)
    monkeypatch.setattr(harm_composition, "compose_harm", counted)
    with ThreadPoolExecutor(max_workers=3) as pool:
        results = list(pool.map(lambda _: composed_harm(content(), fact()), range(3)))
    assert len(calls) == 1
    assert sum(r.harm.cached for r in results) == 2
    assert all(r.harm.score == 32 for r in results)


def reviewed_fixture(verdict="disputed", **fields):
    from app.review_models import EvidenceAudit, EvidenceQuote
    result = fact(verdict, **fields)
    result.evidence_audit = [EvidenceAudit(url=SOURCE, kind="page", retrieved_at=result.checked_at, content_sha256="a"*64)]
    result.evidence_quotes = [EvidenceQuote(claim_index=0, source_url=SOURCE, quote="Archived evidence for this claim.")]
    return result


@pytest.mark.parametrize("images", [False, True])
def test_review_combines_text_or_image_score_and_refreshes_only_sources(provider, monkeypatch, images):
    calls = []
    def source(body):
        calls.append(body)
        result = reviewed_fixture("disputed" if len(calls) == 1 else "supported", images_included=int(images))
        if images:
            result.content_harm.images_assessed = True
        return result
    monkeypatch.setattr(review, "_provider_review", source)
    api = TestClient(main.create_app())
    payload = {"text": "claim", "image_urls": ["https://example.com/image.png"] if images else []}
    first = api.post("/review", json=payload)
    assert first.status_code == 200, first.text
    data = first.json()
    assert data["harm"]["score"] == 34 and data["content_harm"]["score"] == 12
    assert data["harm_composition"]["claim_indices"] == [0]
    repeat = api.post("/review", json=payload).json()
    assert repeat["harm"]["cached"] and repeat["fact_check"]["cached"]
    refreshed = api.post("/review", json={**payload, "use_cache": False}).json()
    assert refreshed["harm"]["score"] == 12 and refreshed["harm_composition"]["factuality_adjustment"] == 0
    assert len(calls) == 2 and len(provider) == 0


def test_failed_refresh_preserves_saved_components(provider, monkeypatch):
    monkeypatch.setattr(review, "_provider_review", lambda body: reviewed_fixture())
    body = ReviewRequest(text="saved disputed claim")
    saved = review.review_item(body)
    def unavailable(body):
        raise ServiceError("agent_failed")
    monkeypatch.setattr(review, "_provider_review", unavailable)
    failed = review.review_item(body.model_copy(update={"use_cache": False}))
    assert failed.error_code == "agent_failed" and failed.disposition == "unavailable"
    assert failed.harm_composition.status == "unavailable" and not failed.harm.cached
    again = review.review_item(body)
    assert again.harm.score == saved.harm.score == 34
    assert again.harm.cached and again.fact_check.checked_at == saved.fact_check.checked_at
    assert len(provider) == 0


def test_failed_components_never_save_composed_success(monkeypatch):
    def no_store(*a, **kw):
        raise AssertionError("Failed components must not be stored")
    monkeypatch.setattr(harm_composition, "ResultCache", no_store)
    assert composed_harm(content(), None).composition.status == "unavailable"
    fallback = composed_harm(content(fallback_reason="agent_failed"), fact())
    assert not fallback.harm.cached and fallback.harm.fallback_reason == "agent_failed"


def test_cache_failure_is_explicit(monkeypatch):
    def no_store(*a, **kw):
        raise CacheError()
    monkeypatch.setattr(harm_composition, "ResultCache", no_store)
    with pytest.raises(CacheError):
        composed_harm(content(), fact())


def test_combined_score_is_persisted():
    result = composed_harm(content(), fact())
    store = ResultCache(get_settings().cache_path)
    row = store.read_many([composition_key(content(), fact())], ComposedHarm, "composed-harm")
    assert next(iter(row.values())).value == result


def test_factuality_distinguishes_public_stakes_audited_provenance_and_minor_errors():
    evidence = fact("disputed", ["disputed", "disputed", "mixed", "unverifiable"])
    evidence.claims[0].claim = "Nov 4 is labeled 'ELECTION DAY' on the chart."
    evidence.claims[1].claim = "Polling places close at noon on election day."
    evidence.claims[2].claim = "A routine claim."
    evidence.claims[3].claim = "An unverified allegation about the election."
    second = "https://other.example.net/public-record"
    evidence.sources.append(evidence.sources[0].model_copy(update={"url": second}))
    evidence.claims[1].source_urls.append(second)
    from app.review_models import EvidenceAudit, EvidenceQuote
    evidence.evidence_audit = [
        EvidenceAudit(url=url, kind="page", retrieved_at=evidence.checked_at, content_sha256=str(index))
        for index, url in enumerate((SOURCE, second))
    ]
    evidence.evidence_quotes = [
        EvidenceQuote(claim_index=1, source_url=SOURCE, quote="County polls will close at eight this evening."),
        EvidenceQuote(claim_index=1, source_url=second, quote="The state directs counties to keep polling open until 8 p.m."),
        EvidenceQuote(claim_index=0, source_url=second, quote="This unaffiliated passage does not belong to claim zero."),
    ]
    result = compose_harm(content(0, "none"), evidence).composition
    serious, mixed, unsupported, minor = result.contributions
    assert (serious.claim_index, serious.base_points, serious.factors.evidence_points) == (1, 29, 4)
    assert serious.factors.stakes_points == 5
    assert (minor.claim_index, minor.base_points, minor.factors.evidence_points) == (0, 5, 0)
    assert minor.factors.materiality == "incidental"
    assert (mixed.claim_index, mixed.base_points, mixed.weight) == (2, 10, 0.5)
    assert (unsupported.claim_index, unsupported.base_points, unsupported.weight) == (3, 10, 0.25)
    assert result.factuality_risk == 37 and result.uncertain_claim_indices == [3]

    evidence.evidence_quotes[1].quote = evidence.evidence_quotes[0].quote
    assert compose_harm(content(), evidence).composition.contributions[0].base_points == 27

    linked = evidence.content_harm.findings[0]
    linked.category = "misinformation"
    linked.claim_indices = [1]
    grade = compose_harm(content(), evidence).composition.contributions[0]
    assert grade.base_points == 30 and grade.factors.linked_harm_points == 3
    linked.status = "possible"
    assert compose_harm(content(), evidence).composition.contributions[0].base_points == 27


def test_implied_image_expectation_has_a_minor_discrepancy_cap():
    evidence = fact(images_included=1)
    evidence.claims[0].claim = "/claim The person expects to receive a pardon (implied by the quoted statement)"
    assert compose_harm(content(0, "none"), evidence).composition.factuality_risk == 5
