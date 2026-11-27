"""Compare item evidence with a curated set of New Testament teachings."""
from __future__ import annotations

import re
from typing import NamedTuple
from urllib.parse import urlencode

from .review_models import ChristianAlignment, ChristianObservation, FactReview, ReviewRequest, ScriptureReference

RUBRIC_VERSION = "christian-alignment-v2"
COMMITMENT = r"(?:we (?:should|must|will|can|need to)|i will|let['’]s|please)\s+"
NEIGHBORS = r"(?:the (?:hungry|homeless|poor|sick|unhoused)|(?:hungry|unhoused) people|refugees|families in need)"
QUOTED_TEXT = re.compile(r'“[^”]*(?:”|$)|"[^"]*(?:"|$)|(?<!\w)\'[^\'\n]+\'(?!\w)')


def scripture(reference: str, teaching: str) -> ScriptureReference:
    query = urlencode({"search": reference.replace("–", "-"), "version": "NRSVUE"})
    return ScriptureReference(reference=reference, url=f"https://www.biblegateway.com/passage/?{query}", teaching=teaching)


SAMARITAN = scripture("Luke 10:33–37", "In the Good Samaritan parable, a traveler shows compassion by tending to an injured stranger.")
HUMILITY = scripture("Luke 18:9–14", "Jesus contrasts self-exaltation and contempt with a person who acknowledges his own faults.")
MERCY = scripture("Luke 6:27–28, 36–37", "Jesus calls for kindness toward enemies, mercy toward others, and forgiveness.")
CARE = scripture("Matthew 25:35–40", "Jesus describes feeding the hungry, welcoming strangers, and caring for those in need as service to him.")
DIGNITY = scripture("James 3:9–10", "James challenges speech that curses people who bear God's likeness.")
SPEECH = scripture("Ephesians 4:29", "Paul calls for speech that builds up the people who hear it.")
TRUTH = scripture("Ephesians 4:25", "Paul calls on people to put away falsehood and speak truthfully to their neighbors.")


class Reading(NamedTuple):
    trait: str
    behavior: str
    scripture: ScriptureReference
    application: str


HELP = Reading("compassion", "Offering compassion", SAMARITAN,
               "The appeal to notice and respond to suffering reflects the neighborliness shown by the Samaritan.")
ADMIT = Reading("humility", "Acknowledging a fault", HUMILITY,
                "Taking responsibility follows the parable's emphasis on examining one's own conduct.")
FORGIVE = Reading("mercy", "Choosing mercy", MERCY,
                  "The call to forgive or forgo revenge puts mercy into practice in a disagreement.")
PROVIDE = Reading("care_for_vulnerable", "Meeting a concrete need", CARE,
                  "The appeal to feed, shelter, welcome, or protect people in need echoes the acts of care Jesus names.")
EXALT = Reading("humility", "Claiming personal infallibility", HUMILITY,
                "Claims of being uniquely capable or incapable of error sit in tension with the parable. Acknowledge limits and others' contributions.")
RETALIATE = Reading("mercy", "Calling for retaliation", MERCY,
                    "A call for revenge runs against Jesus' teaching on responding to enemies. Seek accountability while refusing retaliation.")
THREAT = Reading("mercy", "Promoting violence or intimidation", MERCY,
                 "The identified language promotes harm or intimidation. Jesus' teaching points toward protecting people and responding without revenge.")
DEGRADE = Reading("compassion", "Degrading people or groups", DIGNITY,
                  "The language demeans people. James gives a reason to preserve their dignity even in disagreement. Criticize specific conduct without degrading the person or group.")
ABUSE = Reading("compassion", "Targeted contempt or harassment", SPEECH,
                "The identified attack tears people down. Paul's instruction points toward naming the disagreement in terms others can act on, without public humiliation.")
EXCLUDE = Reading("care_for_vulnerable", "Exclusionary rhetoric", CARE,
                  "Jesus places welcome and care for people in need at the center of this passage. Discuss the specific question while accounting for the people affected.")
CORRECT = Reading("truthful_speech", "An assertion contradicted by evidence", TRUTH,
                  "The saved fact check found evidence against this assertion. The teaching points toward correcting the claim and sharing the source before repeating it.")


TEXT_RULES = (
    ("supports", HELP, COMMITMENT + r"(?:listen to|stand with|comfort|show compassion to)\s+"
                              r"(?:those who are suffering|people who are hurting|people in pain|victims)\b"),
    ("supports", ADMIT, r"(?:i|we) (?:was wrong|were wrong|made a mistake|apologize(?:d)?|take responsibility)\b"),
    ("supports", FORGIVE, COMMITMENT + r"(?:forgive|love our enemies|show mercy to|extend mercy to|refuse to retaliate|oppose retaliation)\b"),
    ("supports", PROVIDE, COMMITMENT + r"(?:feed|shelter|welcome|care for|provide for|help|protect)\s+" + NEIGHBORS + r"\b"),
    ("clashes", EXALT, r"(?:i|we) (?:never make mistakes|never apologize|cannot be wrong)\b|i alone can fix\b"),
    ("clashes", RETALIATE, COMMITMENT + r"(?:show no mercy|take revenge|get revenge|retaliate against)\b"),
)
CUES = [(direction, reading, re.compile(pattern, re.I)) for direction, reading, pattern in TEXT_RULES]
FINDING_READINGS = {
    "dehumanization": DEGRADE,
    "hate_slur": DEGRADE,
    "scapegoating": DEGRADE,
    "coded_hate": DEGRADE,
    "harassment": ABUSE,
    "harassment_campaign": ABUSE,
    "extreme_hostility": ABUSE,
    "credible_threat_language": THREAT,
    "direct_violence": THREAT,
    "incitement": THREAT,
    "exclusionary_rhetoric": EXCLUDE,
}


def christian_alignment(body: ReviewRequest, fact: FactReview) -> ChristianAlignment:
    signals = {}

    def add(reading, direction, excerpt, source, fact_source_url=None):
        key = (reading.behavior, direction)
        if key not in signals:
            signals[key] = ChristianObservation(trait=reading.trait, behavior=reading.behavior,
                direction=direction, excerpt=excerpt[:300], source=source, scripture=reading.scripture,
                application=reading.application, fact_source_url=fact_source_url)

    for line in body.text.splitlines():
        if line.lstrip().startswith(">"):
            continue
        for sentence in re.findall(r"[^.!?]+[.!?]*", QUOTED_TEXT.sub(" ", line)):
            sentence = sentence.strip()
            if not sentence or "?" in sentence or sentence not in line:
                continue
            for direction, reading, pattern in CUES:
                match = pattern.match(sentence)
                if match and not re.search(r"\b(?:but|unless|except|not|never)\b", sentence[match.end():], re.I):
                    add(reading, direction, sentence, "text")

    original = " ".join(body.text.split())
    for finding in fact.content_harm.findings:
        reading = FINDING_READINGS.get(finding.category)
        if finding.status != "identified" or not reading:
            continue
        if finding.evidence_from == "text" and " ".join(finding.excerpt.split()) not in original:
            continue
        if finding.evidence_from == "image" and (not body.image_urls or not fact.content_harm.images_assessed):
            continue
        add(reading, "clashes", finding.excerpt, finding.evidence_from)

    # Truthfulness comparisons require a disputed verdict with its own audited
    # passage. Keep the extracted claim visibly distinct from an original quote.
    if fact.verification_method == "web_sources" and fact.sources_checked:
        audited = {audit.url for audit in fact.evidence_audit}
        for quote in fact.evidence_quotes:
            if quote.claim_index >= len(fact.claims):
                continue
            claim = fact.claims[quote.claim_index]
            if claim.verdict == "disputed" and quote.source_url in audited and quote.source_url in claim.source_urls:
                add(CORRECT, "clashes", claim.claim, "reviewed_claim", quote.source_url)
                break

    directions = {signal.direction for signal in signals.values()}
    verdict = "mixed" if len(directions) == 2 else "aligns" if "supports" in directions else "in_tension" if directions else "unclear"
    return ChristianAlignment(verdict=verdict, signals=list(signals.values()), rubric_version=RUBRIC_VERSION)
