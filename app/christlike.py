"""A conservative rubric derived from the item and its saved harm findings."""
from __future__ import annotations

import re

from .review_models import ChristlikeMeter, ChristlikeSignal, FactReview, ReviewRequest

RUBRIC_VERSION = "christlike-v1"
TRAITS = ("compassion", "humility", "mercy", "care_for_vulnerable")
COMMITMENT = r"(?:we (?:should|must|will|can|need to)|i will|let['’]s|please)\s+"
NEIGHBORS = r"(?:the (?:hungry|homeless|poor|sick|unhoused)|(?:hungry|unhoused) people|refugees|families in need)"
SUPPORT = {
    "compassion": re.compile(COMMITMENT + r"(?:listen to|stand with|comfort|show compassion to)\s+"
                            r"(?:those who are suffering|people who are hurting|people in pain|victims)\b", re.I),
    "humility": re.compile(r"(?:i|we) (?:was wrong|were wrong|made a mistake|apologize(?:d)?|take responsibility)\b", re.I),
    "mercy": re.compile(COMMITMENT + r"(?:forgive|show mercy to|extend mercy to|refuse to retaliate|oppose retaliation)\b", re.I),
    "care_for_vulnerable": re.compile(COMMITMENT + r"(?:feed|shelter|welcome|care for|provide for|help|protect)\s+"
                                     + NEIGHBORS + r"\b", re.I),
}
EXPLICIT_CLASH = {
    "humility": re.compile(r"(?:i|we) (?:never make mistakes|never apologize|cannot be wrong)\b|i alone can fix\b", re.I),
    "mercy": re.compile(COMMITMENT + r"(?:show no mercy|take revenge|retaliate against)\b", re.I),
}
FINDING_TRAITS = {
    "dehumanization": ("compassion",),
    "hate_slur": ("compassion",),
    "harassment": ("compassion",),
    "extreme_hostility": ("compassion",),
    "scapegoating": ("compassion",),
    "coded_hate": ("compassion",),
    "harassment_campaign": ("compassion", "mercy"),
    "credible_threat_language": ("mercy",),
    "direct_violence": ("mercy",),
    "incitement": ("mercy",),
    "exclusionary_rhetoric": ("care_for_vulnerable",),
}
QUOTED_TEXT = re.compile(r'“[^”]*(?:”|$)|"[^"]*(?:"|$)|(?<!\w)\'[^\'\n]+\'(?!\w)')


def christlike_meter(body: ReviewRequest, fact: FactReview) -> ChristlikeMeter:
    signals = {}

    def add(trait, direction, excerpt, source):
        key = (trait, direction)
        if key not in signals:
            signals[key] = ChristlikeSignal(trait=trait, direction=direction, excerpt=excerpt[:240], source=source)

    # Score explicit first-person commitments and defined appeals. Quoted text,
    # questions and the parent/peer context do not count as the writer's position.
    for line in body.text.splitlines():
        if line.lstrip().startswith(">"):
            continue
        unquoted = QUOTED_TEXT.sub(" ", line)
        for sentence in re.findall(r"[^.!?]+[.!?]*", unquoted):
            sentence = sentence.strip()
            if "?" in sentence or not sentence:
                continue
            for direction, rules in (("supports", SUPPORT), ("clashes", EXPLICIT_CLASH)):
                for trait, pattern in rules.items():
                    match = pattern.match(sentence)
                    # Retain exact original phrases and avoid treating a negated
                    # apology or reversed commitment as an affirmative signal.
                    if match and sentence in line and not re.search(r"\b(?:but|unless|except|not|never)\b", sentence[match.end():], re.I):
                        add(trait, direction, sentence, "text")

    normalized_text = " ".join(body.text.split())
    for finding in fact.content_harm.findings:
        traits = FINDING_TRAITS.get(finding.category, ())
        if finding.status != "identified" or not traits:
            continue
        if finding.evidence_from == "text" and " ".join(finding.excerpt.split()) not in normalized_text:
            continue
        if finding.evidence_from == "image" and (not body.image_urls or not fact.content_harm.images_assessed):
            continue
        for trait in traits:
            add(trait, "clashes", finding.excerpt, finding.evidence_from)

    weights = {"supports": 1, "clashes": -1}
    points = 50 + 12.5 * sum(weights[direction] for _, direction in signals)
    return ChristlikeMeter(score=int(points + 0.5) if signals else None, signals=list(signals.values()),
                           rubric_version=RUBRIC_VERSION)
