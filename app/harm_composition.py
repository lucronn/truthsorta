"""Versioned grading of saved evidence. No provider or upstream calls occur here.

Weights are explicit product policy, not calibrated probabilities or proof of harm.
"""
from datetime import datetime, timezone
from pathlib import Path
import math
import re
import unicodedata
from urllib.parse import urlsplit

from .agent import _release
from .budget import wait_for_result
from .cache import ResultCache, cache_key
from .claim_context import PUBLIC_STAKES, is_incidental
from .claim_risk import editorial_lie_indices
from .errors import CacheError
from .harm import _LEVEL_THRESHOLDS, rated_score
from .harm_severity import severity
from .review_evidence import TARGETED, VIOLENCE
from .models import HarmScore
from .review_models import (
    ClaimContribution, ClaimRisk, ComposedHarm, FactReview, FactualityFactors, HarmComposition, ReviewRequest, SpeakerContext,
)
from .settings import get_settings

POLICY_VERSION = "impact-v6"
MAX_COMBINED_HARM = 100
FACTUALITY_POINTS = {"disputed": 20, "mixed": 10}
UNSUPPORTED_POINTS = {"unresearched": 5, "researched": 10, "lie": 20}
PUBLIC_STAKES_POINTS = 5
AUDITED_PASSAGE_POINTS = 2
LINKED_HARM_POINTS = 3
MINOR_CLAIM_CAP = 5
CLAIM_CAP = 30
LINKED_HARM = {"misinformation", "disinformation", "scapegoating", "conspiratorial_targeting", "exclusionary_rhetoric"}
ORIGINAL_POST_HOSTS = {"truthsocial.com", "trumpstruth.org"}
AUTHORITY_UPLIFT = 0.5
ROLE_SOURCE = "https://www.whitehouse.gov/administration/donald-j-trump/"
PARTIAL_COVERAGE = re.compile(r"\b(partial|unexamined|not checked|not verified|could not|unable to|insufficient|unavailable|not analyzed|not analysed|cannot verify|limited source coverage|missing context)\b", re.I)
SOURCE_ACCESS = re.compile(
    r"\b(?:sources?|source pages?|web pages?|articles?|documents?) (?:could not be|were not|were unable to be) "
    r"(?:read|accessed|opened|retrieved)|\b(?:original|initial|retrieved|limited) source coverage\b", re.I,
)
SEPARATE_LIMIT = re.compile(r"\b(?:images?|videos?|audio|attachment|footage|speaker|author identity|intent|missing context|additional claims?)\b", re.I)


def _source_access_resolved(fact: FactReview) -> bool:
    """A later source audit may settle every claim affected by an original retrieval failure."""
    gaps = [note for note in fact.content_harm.limitations if PARTIAL_COVERAGE.search(note)]
    if not gaps or not all(SOURCE_ACCESS.search(note) and not SEPARATE_LIMIT.search(note) for note in gaps):
        return False
    settled = {note.claim_index for note in fact.claim_research if note.status == "concluded"}
    if fact.review_fallback:
        settled.update(fact.review_fallback.resolved_claim_indices)
    claims = [(i, c) for i, c in enumerate(fact.claims) if c.verdict not in {"opinion", "satire"}]
    if not claims or not fact.sources_checked or fact.verification_method != "web_sources":
        return False
    audited = {a.url for a in fact.evidence_audit} & {source.url for source in fact.sources}
    return all(i in settled and c.verdict in {"supported", "disputed", "mixed"} and any(
        q.claim_index == i and q.source_url in audited and q.source_url in c.source_urls for q in fact.evidence_quotes
    ) for i, c in claims)


def _round(value: float) -> int:
    return math.floor(value + 0.5)


def speaker_context(body: ReviewRequest | None = None, fact: FactReview | None = None, *,
                    cache_path: Path | None = None) -> SpeakerContext:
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
        second = (datetime(2025, 1, 20, 17, tzinfo=timezone.utc) <= stamp < datetime(2029, 1, 20, 17, tzinfo=timezone.utc)
                  and stamp <= datetime.now(timezone.utc))
        if not (first or second):
            return SpeakerContext(basis="The supplied date is outside the documented presidential periods.")
    except ValueError:
        return SpeakerContext()
    indices = editorial_lie_indices(body, fact, cache_path or get_settings().cache_path) if fact else []
    return SpeakerContext(role="us_president", uplift=AUTHORITY_UPLIFT, role_source=ROLE_SOURCE,
                          editorial_lie_indices=indices,
                          basis=f"Attributed author/date: @realDonaldTrump, {stamp.date().isoformat()}.",
                          potential_reach="Presidential authority and potential national/global amplification; actual exposure is not measured.")


def _claim_identity(text: str) -> str:
    return " ".join(re.findall(r"\w+", unicodedata.normalize("NFKC", text).casefold()))



def _factuality_contributions(fact: FactReview, speaker: SpeakerContext) -> tuple[list[ClaimContribution], list[ClaimRisk]]:
    sources = {source.url for source in fact.sources} if fact.sources_checked and fact.verification_method == "web_sources" else set()
    researched = {n.claim_index for n in fact.claim_research if n.status == "inconclusive" and n.sources_reviewed > 0}
    risks = []
    audits = {audit.url: audit.content_sha256 for audit in fact.evidence_audit if audit.content_sha256}
    linked_claims = {index for finding in fact.content_harm.findings
                     if finding.status == "identified" and finding.confidence != "low" and finding.category in LINKED_HARM
                     for index in finding.claim_indices}
    unique = {}
    for index, claim in fact.material_claims():
        tier = None
        if claim.verdict == "unverifiable":
            tier = "researched" if index in researched else "unresearched"
            if index in researched and speaker.role == "us_president" and index in speaker.editorial_lie_indices:
                tier = "lie"
            base = UNSUPPORTED_POINTS[tier]
        elif claim.verdict in FACTUALITY_POINTS and claim.source_urls and set(claim.source_urls).issubset(sources):
            base = FACTUALITY_POINTS[claim.verdict]
        else:
            continue
        identity = _claim_identity(claim.claim) or claim.claim.strip()
        materiality = "incidental" if is_incidental(claim.claim, has_images=bool(fact.images_included)) else (
            "public" if any(pattern.search(claim.claim) for pattern, _ in PUBLIC_STAKES) else "ordinary"
        )
        matched = []
        for quote in (() if tier else fact.evidence_quotes):
            if quote.claim_index != index or quote.source_url not in claim.source_urls or quote.source_url not in audits:
                continue
            host = (urlsplit(quote.source_url).hostname or "").lower().rstrip(".").removeprefix("www.")
            if not any(host == site or host.endswith("." + site) for site in ORIGINAL_POST_HOSTS):
                matched.append((host, audits[quote.source_url], _claim_identity(quote.quote)))
        distinct = any(all(a != b for a, b in zip(left, right))
                       for i, left in enumerate(matched) for right in matched[i + 1:])
        factors = FactualityFactors(
            verdict_points=base, materiality=materiality,
            stakes_points=PUBLIC_STAKES_POINTS if materiality == "public" else 0,
            evidence_points=AUDITED_PASSAGE_POINTS * (2 if distinct else int(bool(matched))),
            linked_harm_points=LINKED_HARM_POINTS if index in linked_claims else 0,
        )
        cap = MINOR_CLAIM_CAP if materiality == "incidental" else CLAIM_CAP
        points = min(cap, factors.verdict_points + factors.stakes_points + factors.evidence_points + factors.linked_harm_points)
        if tier:
            risks.append(ClaimRisk(claim_index=index, points=points, editorial_label="lie" if tier == "lie" else "unsupported"))
        previous = unique.get(identity)
        if previous is None or (points, claim.verdict == "disputed") > (previous[0], previous[2] == "disputed"):
            unique[identity] = (points, index, claim.verdict, factors)
    ordered = sorted(unique.values(), key=lambda row: (-row[0], row[2] != "disputed", row[1]))
    return [ClaimContribution(
        claim_index=index, verdict=verdict, base_points=points, weight=0.5 ** rank,
        weighted_points=points * 0.5 ** rank, factors=factors,
    ) for rank, (points, index, verdict, factors) in enumerate(ordered)], risks


def compose_harm(content: HarmScore, fact: FactReview | None, speaker: SpeakerContext | None = None, *,
                 body: ReviewRequest | None = None) -> ComposedHarm:
    speaker = speaker or SpeakerContext()
    risk, basis, contributions = 0, "no_adjustment" if fact else "unavailable", []
    uncertain, partial, claim_risks = [], False, []
    if fact:
        uncertain = [i for i, claim in fact.material_claims() if claim.verdict == "unverifiable"]
        partial = any(PARTIAL_COVERAGE.search(note) for note in fact.content_harm.limitations) and not _source_access_resolved(fact)
        if any(c.verdict in {"supported", "disputed", "mixed"} for _, c in fact.material_claims()) and not (fact.sources_checked and fact.verification_method == "web_sources"):
            partial = True
        contributions, claim_risks = _factuality_contributions(fact, speaker)
        risk = _round(sum(c.weighted_points for c in contributions))
        if contributions:
            verdicts = {c.verdict for c in contributions}
            basis = next(v for v in ("disputed", "mixed", "unverifiable") if v in verdicts)
    # Influence can amplify identified risk, never manufacture it from zero or
    # from an unavailable source review. It does not assert a measured audience.
    authority = _round((content.score + risk) * speaker.uplift) if fact else 0
    band = severity(content.score, fact, body)
    content_score = band.with_risk(0) if fact else band.content
    after_facts = band.with_risk(risk) if fact else content_score
    total = band.with_risk(risk + authority) if fact else content_score
    applied = after_facts - content_score
    authority_applied = total - after_facts
    limited = total == band.ceiling and content_score + risk + authority > total
    if fact is None:
        explanation = "Fact check unavailable. This is the content score only; no regrade has been completed."
    else:
        explanation = band.explanation
        if band.basis != "visually_reinforced" and (risk > applied or authority > authority_applied or content_score < content.score):
            explanation += " Additional points carry less weight at higher scores."
        explanation = explanation.strip() or ("Factuality risk counts in full." if risk else "Content alone determines this score.")
    evidence_status = "unavailable" if fact is None else "gaps" if uncertain or partial or (fact.verdict == "unverifiable" and not fact.claims) else "complete"
    evidence_note = ("Saved evidence is unavailable." if fact is None else
                     ("The saved review reports incomplete coverage. " if partial else "") +
                     ("Unsupported claims receive editorial risk points. Intent remains unknown." if uncertain else "")
                     if evidence_status == "gaps" else
                     "Uses the saved claims and citations only; original source dates and limitations still apply.")
    composition = HarmComposition(
        policy_version=POLICY_VERSION, status="complete" if fact else "unavailable",
        content_score=content_score, factuality_risk=risk, factuality_adjustment=applied,
        authority_risk=authority, authority_adjustment=authority_applied, speaker=speaker,
        contributions=contributions, claim_risks=claim_risks, uncertain_claim_indices=uncertain, evidence_status=evidence_status,
        evidence_note=evidence_note, severity_ceiling=band.ceiling, severity_basis=band.basis, ceiling_applied=limited,
        combined_score=total, basis=basis, claim_indices=[c.claim_index for c in contributions], explanation=explanation,
        graded_at=datetime.now(timezone.utc).isoformat(),
    )
    harm = rated_score(content, total).model_copy(deep=True, update={
        "cached": False,
        "rationale": f"{content.rationale} {explanation}",
    })
    return ComposedHarm(harm=harm, composition=composition)


def composition_key(content: HarmScore, fact: FactReview, speaker: SpeakerContext | None = None, *,
                    body: ReviewRequest | None = None) -> str:
    return cache_key("composed-harm", {
        "policy": POLICY_VERSION, "points": FACTUALITY_POINTS, "unsupported": UNSUPPORTED_POINTS,
        **({"violence_criteria": 2} if any(f.category in VIOLENCE for f in fact.content_harm.findings) else {}),
        **({"targeted_criteria": 2} if any(f.category in TARGETED for f in fact.content_harm.findings) else {}),
        "decay": 0.5, "authority_uplift": AUTHORITY_UPLIFT,
        "public_stakes_points": PUBLIC_STAKES_POINTS, "audited_passage_points": AUDITED_PASSAGE_POINTS,
        "linked_harm_points": LINKED_HARM_POINTS, "minor_cap": MINOR_CLAIM_CAP, "claim_cap": CLAIM_CAP,
        "max_combined_harm": MAX_COMBINED_HARM, "rounding": "half_up", "coverage_pattern": PARTIAL_COVERAGE.pattern,
        **({"source_access_settled": True} if _source_access_resolved(fact) else {}),
        "thresholds": [(score, name) for score, _, name in _LEVEL_THRESHOLDS],
    }, {
        "content": content.model_dump(exclude={"cached"}),
        "fact": fact.model_dump(exclude={"cached", "latency_ms"}),
        "speaker": (speaker or SpeakerContext()).model_dump(),
        "attribution": [body.text, len(body.image_urls)] if body else None,
    })


def composed_harm(content: HarmScore, fact: FactReview | None, speaker: SpeakerContext | None = None, *,
                  body: ReviewRequest | None = None, store: ResultCache | None = None, read_only: bool = False) -> ComposedHarm:
    if fact is None or content.fallback_reason:
        return compose_harm(content, fact, speaker, body=body)
    cfg = get_settings()
    store = store or ResultCache(cfg.cache_path, lease_seconds=cfg.lease_seconds)
    key = composition_key(content, fact, speaker, body=body)
    while True:
        previous = store.read_many([key], ComposedHarm, "composed-harm").get(key)
        if previous:
            result = previous.value.model_copy(deep=True)
            result.harm.cached = result.composition.cached = True
            return result
        if read_only:
            result = compose_harm(content, fact, speaker, body=body)
            result.harm.cached = result.composition.cached = True
            result.composition.graded_at = None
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
            result = compose_harm(content, fact, speaker, body=body)
            if not store.complete(claim, result, "composed-harm"):
                raise CacheError("cache_busy")
            return result
        finally:
            _release(store, [claim])
