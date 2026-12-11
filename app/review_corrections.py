"""Apply documented editorial corrections to saved reviews at read time."""
from __future__ import annotations

import hashlib
import re

from .review_models import DetailedHarm, FactReview, ReviewRequest
from .text import clean_text, unique_evidence_range

# The comment presents quoted dialogue as criticism of Trump. Only apply the
# correction to that exact revision, preserving the original cached review.
_QUOTED_CRITICISM = {
    "117656604894284461": "3f7bc5570bef0a1c7bbc7710aa49a3f00afe0856553e34c47e83f01c7a8c88e2",
}

# This saved finding quotes an allegation repeated in two calls to repost.
# The first instance carries the supporting context for the saved finding.
_CHECKED_ANCHORS = {
    "117694577399124462": (
        "57ba4eaff137833cc914418fc8b565ad0edc6e7a970844b17e199fdcd49e3e7f",
        "Fraudulent Midterm Elections have been fully and properly addressed",
        "until We-The-People are finally satisfied that the Fraudulent Midterm Elections have been fully and properly addressed",
    ),
}

# Earlier reviews used opinion/satire even when their written assessment
# explicitly recorded that the inspected item made no factual assertion.
_NO_ASSERTION = re.compile(
    r"(?:^|[.!?]\s+)(?:(?:the|this) (?:post|item|image|caption)|it) "
    r"(?:(?:contains|makes|presents) no (?:checkable |verifiable |substantive )?factual (?:claims?|assertions?)"
    r"|is (?:a|an) [^.,!?\n]{1,60}, not a (?:checkable |verifiable |substantive )?factual (?:claim|assertion))"
    r"[.!?](?:\s|$)", re.I)


def _assessed_no_assertion(body: ReviewRequest, fact: FactReview) -> bool:
    if fact.fact_check_status is not None or not _NO_ASSERTION.search(fact.explanation):
        return False
    if body.media_present or body.image_urls:
        if not (body.image_urls and fact.images_included and fact.content_harm.images_assessed):
            return False
    wording = re.sub(r"https?://\S+", "", body.text, flags=re.I).strip()
    return bool(body.image_urls and fact.content_harm.images_assessed or wording and wording.casefold() != "rt:")


def repair_checked_anchor(body: ReviewRequest, fact: FactReview) -> FactReview:
    correction = _CHECKED_ANCHORS.get(body.item_id or "")
    if not correction or body.item_type != "comment":
        return fact
    fingerprint, previous, verified = correction
    text = clean_text(body.text)
    if hashlib.sha256(text.encode()).hexdigest() != fingerprint or not unique_evidence_range(text, verified):
        return fact
    harm = fact.content_harm
    findings = [
        f.model_copy(update={"excerpt": verified}) if f.evidence_from == "text"
        and f.category == "conspiratorial_targeting" and f.excerpt == previous else f for f in harm.findings
    ]
    return fact.model_copy(update={"content_harm": harm.model_copy(update={"findings": findings})})


def presidential_verdict(body: ReviewRequest, fact: FactReview) -> FactReview:
    """Replace legacy dismissive verdicts without rewriting saved evidence or scores."""
    if not body.presidential_post:
        return fact
    nonfactual = {"opinion", "satire"}
    if not fact.claims:
        if (fact.fact_check_status == "no_verifiable_claim" and body.media_present and
                not body.text.strip() and not body.image_urls and not fact.images_included):
            return fact.model_copy(update={
                "verdict": "unverifiable", "fact_check_status": "insufficient_evidence",
                "explanation": "The review had no caption, transcript or assessed images for this attachment.",
            })
        if fact.fact_check_status == "no_verifiable_claim" or fact.verdict in nonfactual and _assessed_no_assertion(body, fact):
            return fact.model_copy(update={"verdict": "no_verifiable_claim", "fact_check_status": "no_verifiable_claim"})
        if fact.verdict in nonfactual:
            return fact.model_copy(update={
                "verdict": "unverifiable",
                "explanation": "The saved review contains no source assessment for a factual conclusion. A source recheck can address that gap.",
                "fact_check_status": "insufficient_evidence",
            })
        return fact
    if fact.verdict not in nonfactual and not any(claim.verdict in nonfactual for claim in fact.claims):
        return fact

    from .free_review import aggregate_verdict
    claims = [
        claim.model_copy(update={
            "verdict": "unverifiable",
            "explanation": "The saved assessment did not establish a factual verdict for this assertion.",
        }) if claim.verdict in nonfactual else claim
        for claim in fact.claims
    ]
    verdict = aggregate_verdict([claim.model_dump() for claim in claims], "unverifiable")
    updates = {"claims": claims, "verdict": verdict}
    if any(claim.verdict == "unverifiable" for claim in claims):
        updates.update(fact_check_status="insufficient_evidence")
    if fact.verdict in nonfactual:
        updates.update(explanation="The claim assessments below show where the source record supports a factual conclusion.")
    return fact.model_copy(update=updates)


def correct_review_attribution(body: ReviewRequest, fact: FactReview) -> FactReview:
    fact = repair_checked_anchor(body, fact)
    fingerprint = _QUOTED_CRITICISM.get(body.item_id or "")
    if (not fingerprint or body.item_type != "comment" or body.media_present or body.image_urls
            or hashlib.sha256(body.text.encode()).hexdigest() != fingerprint):
        return fact

    return fact.model_copy(update={
        "summary": "The comment uses quoted dialogue to criticize Trump.",
        "verdict": "opinion",
        "explanation": "The saved review was corrected to attribute the violent language to the quoted dialogue. The historical wording of the quotation remains unverified.",
        "claims": [],
        "sources": [],
        "sources_checked": False,
        "verification_method": "no_external_evidence",
        "fact_check_status": "no_verifiable_claim",
        "evidence_quotes": [],
        "evidence_audit": [],
        "claim_research": [],
        "review_fallback": None,
        "content_harm": DetailedHarm(
            score=0, level="none", categories=[], findings=[], images_assessed=False,
            rationale="The quoted criticism does not establish an admission, threat, or endorsement of violence by the commenter.",
            limitations=["The original source and wording of the quoted dialogue have not been verified."],
        ),
    })
