"""Evidence bands for posts and replies, including pre-link archive records."""
from dataclasses import dataclass
import re
from typing import Literal

from .harm import standard_points
from .review_evidence import TARGETED, VIOLENCE, attributable_finding_rows, image_finding_speaker
from .review_models import FactReview, HarmFinding, ReviewRequest
from .text import evidence_ranges


_IDENTITY_ABUSE = re.compile(
    r"\b(?:(?:racist|racial(?:i[sz]ed)?|ethnic|anti-?semitic) (?:abuse|trope|attack|slur|caricature|"
    r"stereotype|epithet|dog whistle|conspiracy|insult|derogation|targeting)|exaggerated raciali[sz]ed feature)s?\b", re.I,
)
_GROUP_TARGET = re.compile(
    r"\b(?:(?:black|brown|white|nonwhite|african|native|asian|hispanic|latino|jewish|arab|indigenous|"
    r"raciali[sz]ed|racial|ethnic) (?:people|women|men|americans|groups?|minorities|communities|population)"
    r"|blacks|whites|jews|muslims|asians|latinos|hispanics|arabs)\b", re.I,
)
_GROUP_FRAMING = re.compile(
    r"\b(?:(?:racial|ethnic|religious) (?:groups?|communit(?:y|ies)|minorities)|"
    r"(?:entire|whole) (?:ethnicity|race))\b", re.I,
)
_UNCERTAIN_IDENTITY = re.compile(
    r"\b(?:unclear|ambiguous|uncertain|does not|cannot|no evidence of|insufficient|"
    r"not (?:enough|sufficient|clearly|establish(?:ed)?))\b[^.!?]{0,65}"
    r"\b(?:racial\w*|racist|ethnic\w*|religious|anti-?semitic|endorse\w*)\b"
    r"|\bendorsement (?:is|remains) (?:unclear|uncertain)\b", re.I,
)
_LETHAL = re.compile(
    r"\b(?:lethal|deadly|kill(?:ing|s|ed)?|murder\w*|execut(?:e[ds]?|ions?)|hang(?:ing|ed)?|"
    r"lynch\w*|exterminat\w*|assassinat\w*|shoot(?:ing)?|put to death|death penalty|gallows)\b", re.I,
)
_URGENT = re.compile(r"\b(?:right now|now|immediately|today|tonight|urgently|at once|asap|without delay)\b", re.I)
_COLLECTIVE = re.compile(r"\b(?:all (?:of )?(?:the |these |those )?\w+|every(?:one|body)?|entire (?:group|population))\b", re.I)


def legacy_group_abuse(finding: HarmFinding) -> bool:
    """Read older reviewers' descriptions of who was attacked and how."""
    if finding.severity_evidence or finding.category not in TARGETED:
        return False
    note = finding.explanation
    if _UNCERTAIN_IDENTITY.search(note):
        return False
    if _IDENTITY_ABUSE.search(note):
        return True
    # A demographic mention in the post or the name of an individual alone
    # cannot establish collective abuse. Use only the reviewer's finding.
    if finding.category not in {"dehumanization", "dog_whistle", "exclusionary_rhetoric",
                                "scapegoating", "conspiratorial_targeting"}:
        return False
    # Older target fields sometimes append context about other people.
    target = (finding.target or "").partition(";")[0]
    return bool(_GROUP_TARGET.search(target) or _GROUP_FRAMING.search(note))


def _legacy_visual_pair(finding: HarmFinding) -> bool:
    """Earlier image assessments sometimes documented both elements in one finding."""
    if (finding.severity_evidence or finding.evidence_from != "image"
            or finding.category != "incitement" or finding.confidence != "high"):
        return False
    # Require the reviewer's positive attribution, a concrete depiction and an
    # express link. Words on an image, even if violent, cannot supply the link.
    note = finding.explanation
    if re.search(r"\b(?:negates?|denounc\w*|condemns?|rejects?|opposes?|condemnation|unrelated|"
                 r"does not (?:urge|support|endorse|reinforce|call)|no (?:endorsement|call))\b", note, re.I):
        return False
    described_call = re.search(
        r"\b(?:calls? for|urges?|demands?|instructs?)[^.!?]{0,70}\b"
        r"(?:executions?|killing|murder|hanging|lynching|physical (?:violence|harm)|lethal (?:force|violence)|"
        r"overwhelming force|attacking|assassination)\b", note, re.I)
    linked_depiction = re.search(
        r"\b(?:paired with (?:an? )?(?:image|depiction|illustration) of (?:an? |the )?"
        r"(?:gallows|noose|execution|hanging|assault|violent act|racial caricature)|"
        r"(?:explosion image|noose|gallows|violent scene|racist caricature) reinforce[s]? (?:the call|that message)|"
        r"(?:illustration|depiction|image) reinforces? (?:the call|that message) by (?:showing|depicting))\b", note, re.I)
    return bool(described_call and linked_depiction)


@dataclass(frozen=True)
class Severity:
    basis: Literal["standard", "critical", "visually_reinforced"]
    ceiling: int
    content: int
    explanation: str

    def with_risk(self, points: int) -> int:
        if self.basis == "standard":
            return standard_points(self.content + points)
        # The critical band has only four additional steps for factuality
        # and reach combined. Their unscaled maximum is 60 + 80.
        return min(self.ceiling, self.content + (points + 16) // 32)


def _linked_call(rows: dict[int, HarmFinding], fact: FactReview) -> bool:
    for cue in rows.values():
        if _legacy_visual_pair(cue):
            return True
        evidence = cue.severity_evidence
        if (cue.evidence_from != "image" or cue.confidence != "high" or not evidence
                or evidence.kind == "violent_call" or evidence.supports_call_index is None):
            continue
        call = rows.get(evidence.supports_call_index)
        if (not call or call.category != "incitement" or call.confidence != "high"
                or not call.severity_evidence or call.severity_evidence.kind != "violent_call"
                or call.severity_evidence.supports_call_index is not None):
            continue
        # Text repeated inside the image is still only one piece of evidence.
        if evidence_ranges(cue.excerpt, call.excerpt) or evidence_ranges(call.excerpt, cue.excerpt):
            continue
        if any(evidence_ranges(block.text, cue.excerpt) for block in fact.screenshot_transcripts):
            continue
        return True
    return False


def severity(raw: int, fact: FactReview | None, body: ReviewRequest | None) -> Severity:
    if not fact:
        # A provisional text score has already gone through text triage.
        return Severity("critical" if raw >= 80 else "standard", 99 if raw >= 80 else 79,
                        min(99, raw), "Only the text was assessed.")

    findings = attributable_finding_rows(body, fact) if body else enumerate(fact.content_harm.findings)
    rows = {i: f for i, f in findings if f.status == "identified" and f.confidence != "low"
            and f.category not in {"misinformation", "disinformation"}
            and f.excerpt.strip() and f.explanation.strip()
            and (f.evidence_from == "text" or body and not image_finding_speaker(f, fact))}
    if body and fact.images_included == len(body.image_urls) and _linked_call(rows, fact):
        return Severity("visually_reinforced", 100, 100,
                        "An assessed visual reinforces a specific call for physical violence.")

    categories = {f.category for f in rows.values()}
    kinds = {f.severity_evidence.kind for f in rows.values() if f.severity_evidence}
    hate = bool(categories & {"hate_slur", "coded_hate"} or "racist_abuse" in kinds
                or any(legacy_group_abuse(f) for f in rows.values()))
    violence = bool(categories & VIOLENCE or kinds & {"violent_act", "violent_call"})
    mobilized = any(f.campaign_scope in {"mobilization_call", "documented_campaign"} for f in rows.values())
    if hate or violence:
        factors = []
        if any((f.target or "").strip() for f in rows.values()):
            factors.append("a specific target")
        if any(f.confidence == "high" for f in rows.values()):
            factors.append("high-confidence evidence")
        if "incitement" in categories:
            factors.append("incitement")
        if mobilized:
            factors.append("mobilization")
        if any(f.evidence_from == "image" for f in rows.values()):
            factors.append("harmful imagery")
        # Evaluate only the attributed violent finding. The parent post, a
        # separate claim and an unrelated occurrence of "now" carry no weight.
        acts = [f for f in rows.values() if f.category in VIOLENCE and f.confidence == "high"]
        lethal = any(_LETHAL.search(f.excerpt) and _LETHAL.search(f.explanation) for f in acts)
        if lethal:
            factors.append("lethal harm")
        if any(_URGENT.search(f.excerpt) for f in acts):
            factors.append("immediacy")
        if any(_COLLECTIVE.search(f.excerpt) and f.target for f in acts):
            factors.append("collective targeting")
        # Most legacy critical grades sit between 70 and 90. Retain distinctions
        # in that range even when the same targets and categories recur.
        strength = (max(0, raw - 50) * 8 + 25) // 50
        score = 80 + strength + len(factors) + 2 * int(hate and violence) + 2 * int(lethal)
        reason = "Targeted hate and violence" if hate and violence else "Targeted hate" if hate else "Violence or intimidation"
        explanation = f"{reason} places this in the critical band."
        if factors:
            explanation += " Additional weight for " + ", ".join(factors) + "."
        return Severity("critical", 99, score, explanation)

    extra = 0
    reasons = []
    if mobilized:
        extra += 5
        reasons.append("organized targeting")
    if len(categories) >= 2 and any(f.target for f in rows.values()):
        extra += 3
        reasons.append("multiple forms of targeted harm")
    explanation = "Additional weight for " + " and ".join(reasons) + "." if reasons else ""
    return Severity("standard", 79, raw + extra, explanation)
