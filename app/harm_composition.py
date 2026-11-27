"""Versioned grading of saved evidence. No provider or upstream calls occur here.

Weights are explicit product policy, not calibrated probabilities or proof of harm.
"""
from datetime import datetime, timezone
import math
import re
import unicodedata

from .agent import _release
from .budget import wait_for_result
from .cache import ResultCache, cache_key
from .errors import CacheError
from .harm import _LEVEL_THRESHOLDS
from .models import HarmScore
from .review_models import (
    ClaimContribution, ComposedHarm, FactReview, HarmComposition, ReviewRequest, SpeakerContext,
)
from .settings import get_settings

POLICY_VERSION = "impact-v2"
FACTUALITY_POINTS = {"disputed": 30, "mixed": 20}
AUTHORITY_UPLIFT = 0.5
ROLE_VERIFIED_THROUGH = "2026-11-26"
ROLE_SOURCE = "https://www.whitehouse.gov/administration/donald-j-trump/"
PARTIAL_COVERAGE = re.compile(r"\b(partial|unexamined|not checked|not verified|could not|unable to|insufficient|unavailable|not analyzed|not analysed|cannot verify|limited source coverage|missing context)\b", re.I)


def _round(value: float) -> int:
    return math.floor(value + 0.5)


def speaker_context(body: ReviewRequest | None = None) -> SpeakerContext:
    # Context is supplied attribution, not proof that an arbitrary API input was
    # actually authored by this person. Match the first-party prefix only: parent
    # text, a quoted username and ordinary commenters cannot acquire this role.
    if body is None or body.item_type != "post":
        return SpeakerContext()
    match = re.match(r"^Author: @realDonaldTrump\. Posted: (\S+)\. (?:$|Parent post:)", body.context, re.I)
    if not match:
        return SpeakerContext()
    try:
        stamp = datetime.fromisoformat(match[1].replace("Z", "+00:00"))
        if stamp.tzinfo is None:
            return SpeakerContext()
        stamp = stamp.astimezone(timezone.utc)
        first = datetime(2017, 1, 20, 17, tzinfo=timezone.utc) <= stamp < datetime(2021, 1, 20, 17, tzinfo=timezone.utc)
        second = datetime(2025, 1, 20, 17, tzinfo=timezone.utc) <= stamp and stamp.date().isoformat() <= ROLE_VERIFIED_THROUGH
        if not (first or second):
            return SpeakerContext(basis="The supplied date is outside the documented presidential periods.")
    except ValueError:
        return SpeakerContext()
    return SpeakerContext(role="us_president", uplift=AUTHORITY_UPLIFT, role_source=ROLE_SOURCE,
                          basis=f"Attributed author/date: @realDonaldTrump, {stamp.date().isoformat()}. Role profile verified through {ROLE_VERIFIED_THROUGH}; attribution is supplied context.",
                          potential_reach="Presidential authority and potential national/global amplification; actual exposure is not measured.")


def _claim_identity(text: str) -> str:
    return " ".join(re.findall(r"\w+", unicodedata.normalize("NFKC", text).casefold()))


def compose_harm(content: HarmScore, fact: FactReview | None, speaker: SpeakerContext | None = None) -> ComposedHarm:
    speaker = speaker or SpeakerContext()
    risk, basis, contributions = 0, "no_adjustment" if fact else "unavailable", []
    uncertain, partial = [], False
    if fact:
        uncertain = [i for i, claim in enumerate(fact.claims) if claim.verdict == "unverifiable"]
        partial = any(PARTIAL_COVERAGE.search(note) for note in fact.content_harm.limitations)
        if any(c.verdict in {"supported", "disputed", "mixed"} for c in fact.claims) and not (fact.sources_checked and fact.verification_method == "web_sources"):
            partial = True
        if fact.sources_checked and fact.verification_method == "web_sources":
            sources = {source.url for source in fact.sources}
            unique = {}
            for i, claim in enumerate(fact.claims):
                if claim.verdict not in FACTUALITY_POINTS or not claim.source_urls or not set(claim.source_urls).issubset(sources):
                    continue
                identity = _claim_identity(claim.claim)
                if not identity:
                    continue
                previous = unique.get(identity)
                if previous is None or FACTUALITY_POINTS[claim.verdict] > FACTUALITY_POINTS[previous[1].verdict]:
                    unique[identity] = (i, claim)
            ordered = sorted(unique.values(), key=lambda pair: (-FACTUALITY_POINTS[pair[1].verdict], pair[0]))
            contributions = [ClaimContribution(claim_index=i, verdict=claim.verdict,
                base_points=FACTUALITY_POINTS[claim.verdict], weight=0.5 ** rank,
                weighted_points=FACTUALITY_POINTS[claim.verdict] * 0.5 ** rank)
                for rank, (i, claim) in enumerate(ordered)]
            risk = _round(sum(c.weighted_points for c in contributions))
            if contributions:
                basis = contributions[0].verdict
    # Influence can amplify identified risk, never manufacture it from zero or
    # from an unavailable source review. It does not assert a measured audience.
    authority = _round((content.score + risk) * speaker.uplift) if fact else 0
    ceiling = 100 if content.score >= 70 or fact is None else 69
    total = min(ceiling, content.score + risk + authority)
    applied = min(risk, max(0, total - content.score))
    authority_applied = total - content.score - applied
    limited = total < content.score + risk + authority
    if fact is None:
        explanation = "Fact check unavailable. This is the content score only; no regrade has been completed."
    elif contributions:
        explanation = (f"{len(contributions)} distinct cited disputed/mixed claim(s) contribute {risk} information-risk points. "
                       "Weights start at 30 for disputed and 20 for mixed, then halve for each additional claim; the total rounds once.")
    else:
        explanation = "No cited disputed or mixed claim adds information-risk points. Unverified does not mean false."
    if authority:
        explanation += f" Presidential authority/potential reach adds {authority_applied} applied points (50% of evidenced risk before caps); actual audience size is unknown."
    if limited:
        explanation += (" The saved evidence does not establish critical direct-content severity; the derived score is capped at 69."
                        if ceiling == 69 else " The 100-point cap limits applied contributions.")
    evidence_status = "unavailable" if fact is None else "gaps" if uncertain or partial or (fact.verdict == "unverifiable" and not fact.claims) else "complete"
    evidence_note = ("Saved evidence is unavailable." if fact is None else
                     f"{len(uncertain)} claim(s) remain unverified. " + ("The saved review reports incomplete coverage. " if partial else "") +
                     "Uncertainty is not a falsehood finding; the displayed score covers identified risks, and unresolved risks may be missing."
                     if evidence_status == "gaps" else
                     "Uses the saved claims and citations only; original source dates and limitations still apply.")
    level, ordinal = content.level, content.ordinal
    if total > content.score:
        for threshold, candidate, name in _LEVEL_THRESHOLDS:
            if total >= threshold:
                if candidate > ordinal:
                    level, ordinal = name, int(candidate)
                break
    composition = HarmComposition(
        policy_version=POLICY_VERSION, status="complete" if fact else "unavailable",
        content_score=content.score, factuality_risk=risk, factuality_adjustment=applied,
        authority_risk=authority, authority_adjustment=authority_applied, speaker=speaker,
        contributions=contributions, uncertain_claim_indices=uncertain, evidence_status=evidence_status,
        evidence_note=evidence_note, severity_ceiling=ceiling, ceiling_applied=limited,
        combined_score=total, basis=basis, claim_indices=[c.claim_index for c in contributions], explanation=explanation,
        graded_at=datetime.now(timezone.utc).isoformat(),
    )
    harm = content.model_copy(deep=True, update={
        "score": total, "level": level, "ordinal": ordinal, "cached": False,
        "rationale": f"{content.rationale} {explanation}",
    })
    return ComposedHarm(harm=harm, composition=composition)


def composition_key(content: HarmScore, fact: FactReview, speaker: SpeakerContext | None = None) -> str:
    return cache_key("composed-harm", {
        "policy": POLICY_VERSION, "points": FACTUALITY_POINTS, "decay": 0.5, "authority_uplift": AUTHORITY_UPLIFT,
        "critical_requires_content_70": True, "rounding": "half_up", "coverage_pattern": PARTIAL_COVERAGE.pattern,
        "thresholds": [(score, name) for score, _, name in _LEVEL_THRESHOLDS],
    }, {
        "content": content.model_dump(exclude={"cached"}),
        "fact": fact.model_dump(exclude={"cached", "latency_ms"}),
        "speaker": (speaker or SpeakerContext()).model_dump(),
    })


def composed_harm(content: HarmScore, fact: FactReview | None, speaker: SpeakerContext | None = None) -> ComposedHarm:
    if fact is None or content.fallback_reason:
        return compose_harm(content, fact, speaker)
    cfg = get_settings()
    store = ResultCache(cfg.cache_path, lease_seconds=cfg.lease_seconds)
    key = composition_key(content, fact, speaker)
    while True:
        previous = store.read_many([key], ComposedHarm, "composed-harm").get(key)
        if previous:
            result = previous.value.model_copy(deep=True)
            result.harm.cached = result.composition.cached = True
            return result
        claim = store.claim_many([key])[key]
        if claim.state == "ready":
            continue
        if claim.state == "waiting":
            wait_for_result()
            continue
        if claim.state == "backoff":
            raise CacheError("cache_busy")
        try:
            result = compose_harm(content, fact, speaker)
            if not store.complete(claim, result, "composed-harm"):
                raise CacheError("cache_busy")
            return result
        finally:
            _release(store, [claim])
