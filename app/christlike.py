"""Compare saved evidence with selected New Testament teachings."""
from __future__ import annotations

import re
from typing import NamedTuple
from urllib.parse import urlencode, urlsplit

from .claim_context import PUBLIC_STAKES, is_incidental
from .review_assertions import clean_assertion
from .review_evidence import TARGETED, VIOLENCE
from .review_models import (
    ChristianAlignment, ChristianObservation, FactReview, HarmFinding, ReviewRequest, ScriptureReference, SourcedClaim,
)
from .text import anchored_evidence_ranges, clean_text

RUBRIC_VERSION = "christian-alignment-v5"
COMMITMENT = r"(?:we (?:should|must|will|can|need to)|i will|let['’]s|please)\s+"
NEIGHBORS = r"(?:the (?:hungry|homeless|poor|sick|unhoused)|(?:hungry|unhoused) people|refugees|families in need)"
QUOTED_TEXT = re.compile(
    r'“[^”]*(?:”|$)|"[^"]*(?:"|$)|(?<!\w)‘(?:[^’\n]|’(?=\w))+’(?!\w)|'
    r"(?<!\w)'(?:[^'\n]|'(?=\w))+'(?!\w)"
)
REPORTING_PREFIX = re.compile(r"(?!(?:i|we)\b)(?:[\w@.-]+[ \t]+){1,8}(?:said|wrote|posted|quoted)[ \t,:]*", re.I)
QUOTE_REJECTION = r"(?:i|we)\s+(?:(?:strongly|plainly|explicitly)\s+)?(?:condemn|reject|denounce|oppose|disavow)"
REJECTION_PREFIX = re.compile(QUOTE_REJECTION + r"(?:\s+(?:the\s+)?(?:words|quote|statement|language|threat))?\s*[:,]?\s*", re.I)
REJECTION_SUFFIX = re.compile(
    r"[\s.!?,;:—–-]*" + QUOTE_REJECTION + r"\s+(?:(?:it|that|this|these|those)(?:\s+(?:words|language|rhetoric|threat))?"
    r"|the\s+(?:threat|statement|language))[\s.!?]*", re.I,
)
NEGATION = re.compile(r"\b(?:not|never|didn['’]t|haven['’]t)\b", re.I)
EXCEPTION = re.compile(r"\b(?:but|unless|except|not|never)\b", re.I)
BOILERPLATE_THANKS = re.compile(r"^(?:thank you|thanks) for (?:your (?:attention|support|time|interest)|reading)\b", re.I)
PERSONAL_ATTACK = re.compile(
    r"\b(?:lowlife|scumbag|degenerate|idiot|moron|imbecile|coward|loser|clown|"
    r"piece of (?:trash|shit|garbage)|shut up|you (?:are|re) (?:pathetic|stupid|worthless))\b", re.I
)
CONTEMPT = re.compile(
    r"\b(?:vermin|cockroaches|parasites|subhuman|infest\w*|animals|filth|demons|"
    r"bloodthirsty|savages?|retards?|[a-z]+\s+scum|inherently (?:violent|criminal|inferior))\b", re.I
)
GROUP_REFERENCE = re.compile(
    r"\b(?:they|them|those|these|all|people|groups?|communities|immigrants?|refugees?|"
    r"muslims?|jews?|christians?|women|men|voters|democrats|republicans|[a-z]+(?:ians|ites))\b", re.I
)
COLLECTIVE_BLAME = re.compile(
    r"\b(?:all|sole|any and all|entire|100\s*%)\b.{0,100}\b(?:responsib\w*|blame|fault|"
    r"death|destruction|harm|crime|suffering)\b|\b(?:solely|entirely)\s+(?:to blame|responsible)\b", re.I
)
BLAME_LANGUAGE = re.compile(r"\b(?:responsib\w*|blame|fault|caused by)\b", re.I)
PRECAUTION = re.compile(
    r"\b(?:(?:ordered|asked|directed|agreed)\b.{0,80}\bnot to\s+.{1,60}\buntil\b|"
    r"(?:delay|pause|stop|hold off on|evacuate|shelter)\b.{1,160}\b(?:until|to (?:protect|keep people safe|prevent))\b|"
    r"(?:urge|ask|encourage)\b.{1,100}\b(?:evacuate|seek shelter|avoid the area)\b)", re.I
)
SAFETY_ACTION = re.compile(r"\b(?:operation|proceed|do so|evacuat\w*|detonat\w*|hazard\w*|seek shelter|keep people safe)\b", re.I)
SAFETY_CONTEXT = re.compile(
    r"\b(?:public safety|danger(?:ous)?|hazard\w*|fatalit\w*|explosi\w*|"
    r"detonat\w*|fire|flood\w*|evacuat\w*|emergenc\w*|people safe)\b", re.I
)
SATIRE = re.compile(r"\b(?:satir(?:e|ical)|parody|obvious joke|meme caption|joking|obviously humorous)\b", re.I)
OPINION = re.compile(
    r"\b(?:rhetorical (?:hyperbole|exaggeration)|subjective opinion|vague prediction|"
    r"unverifiable (?:opinion|attribution)|speculation about what .{0,40} thinks)\b", re.I
)
INFORMATION_HARM = {"misinformation", "disinformation"}
POST_HOSTS = ("truthsocial.com", "trumpstruth.org")
CAUSATION = re.compile(r"\b(?:100\s*%|(?:entirely|solely|exclusively|only cause)\b)", re.I)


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
JUDGMENT = scripture("Matthew 7:1–5", "Jesus calls on people to examine their own conduct before passing judgment on someone else.")
GRATITUDE = scripture("1 Thessalonians 5:18", "Paul urges his readers to give thanks in all circumstances.")
SAFETY = scripture("Philippians 2:4", "Paul asks his readers to take an interest in other people's welfare.")


class Reading(NamedTuple):
    trait: str
    behavior: str
    scripture: ScriptureReference
    application: str


HELP = Reading("compassion", "Offering compassion", SAMARITAN,
               "This appeal to {action} reflects the Samaritan's willingness to respond to suffering.")
ADMIT = Reading("humility", "Acknowledging a fault", HUMILITY,
                "The admission {quote} applies the parable's call to examine one's own conduct.")
FORGIVE = Reading("mercy", "Choosing mercy", MERCY, "The appeal to {action} brings Jesus' teaching on mercy to this disagreement.")
PROVIDE = Reading("care_for_vulnerable", "Meeting a concrete need", CARE,
                  "The proposal to {action} puts into practice the kind of care Jesus names.")
EXALT = Reading("humility", "Claiming personal infallibility", HUMILITY,
                "The assertion {quote} leaves little room for the self-examination in the parable. Acknowledge limits and others' contributions.")
RETALIATE = Reading("mercy", "Calling for retaliation", MERCY,
                    "The appeal to {action} conflicts with Jesus' teaching on treating enemies. Seek accountability while refusing retaliation.")
THANKS = Reading("humility", "Giving specific thanks", GRATITUDE,
                 "The words {quote} give credit for something the writer received or benefited from, putting Paul's call to give thanks into practice.")
PROTECT = Reading("care_for_vulnerable", "Describing a public-safety precaution", SAFETY,
                  "Giving those exposed to the risk this consideration reflects Paul's teaching.")
THREAT = Reading("mercy", "Promoting violence or intimidation", MERCY,
                 "Jesus' teaching points toward protecting {target} and seeking accountability without intimidation or revenge.")
DEGRADE = Reading("compassion", "Degrading people or groups", DIGNITY,
                  "James' teaching calls for preserving the dignity of {target} while addressing any specific conduct at issue.")
ABUSE = Reading("compassion", "Targeted contempt or harassment", SPEECH,
                "Paul's teaching points toward stating the criticism of {target} in terms that can be addressed, without public humiliation.")
EXCLUDE = Reading("care_for_vulnerable", "Exclusionary rhetoric", CARE,
                  "Jesus' teaching points toward considering what the proposed treatment would mean for {target}, including people who need welcome or care.")
BLAME = Reading("humility", "Assigning blanket blame", JUDGMENT,
                "Jesus' teaching points toward examining everyone's actual responsibilities before assigning the consequences to {target}.")
CORRECT = Reading("truthful_speech", "An assertion contradicted by evidence", TRUTH, "")


TEXT_RULES = (
    ("supports", HELP, COMMITMENT + r"(?P<action>(?:listen to|stand with|comfort|show compassion to)\s+"
                                  r"(?:those who are suffering|people who are hurting|people in pain|victims))\b"),
    ("supports", ADMIT, r"(?:i|we) (?:was wrong|were wrong|made a mistake|apologize(?:d)?|take responsibility)\b"),
    ("supports", FORGIVE, COMMITMENT + r"(?P<action>(?:forgive|love our enemies|show mercy to|extend mercy to|refuse to retaliate|oppose retaliation)\b[^;]*)"),
    ("supports", PROVIDE, COMMITMENT + r"(?P<action>(?:feed|shelter|welcome|care for|provide for|help|protect)\s+" + NEIGHBORS + r")\b"),
    ("supports", THANKS, r"(?:thank you|thanks|(?:i am|i['’]m|we are|we['’]re) (?:grateful|thankful))\s+"
                         r"(?:to\s+[^.!?]{3,120}\s+for\s+|for\s+)[^.!?]{4,}"),
    ("clashes", EXALT, r"(?:i|we) (?:never make mistakes|never apologize|cannot be wrong)\b|i alone can fix\b"),
    ("clashes", RETALIATE, COMMITMENT + r"(?P<action>(?:show no mercy|take revenge|get revenge|retaliate against)\b[^;]*)"),
)
CUES = [(direction, reading, re.compile(pattern, re.I)) for direction, reading, pattern in TEXT_RULES]


def _period(text: str) -> str:
    return text.rstrip(".!? ") + "."


def _quotation_only(text, span, quote) -> bool:
    start, end = span
    if quote.start() <= start and end <= quote.end():
        return True
    if not (start <= quote.start() and quote.end() <= end):
        return False
    before = text[start:quote.start()].strip()
    after = text[quote.end():end]
    punctuation_only = not after.strip(" \r\n\t.!?")
    if REJECTION_PREFIX.fullmatch(before) and punctuation_only:
        return True
    return (not before or bool(REPORTING_PREFIX.fullmatch(before))) and (
        bool(REJECTION_SUFFIX.fullmatch(after)) or bool(before and punctuation_only)
    )


def _grounded_findings(body, fact):
    original = clean_text(body.text)
    quoted = list(QUOTED_TEXT.finditer(original))
    quoted += list(re.finditer(r"(?m)^[ \t]*>[^\n]*", original))
    for finding in fact.content_harm.findings:
        if finding.status != "identified":
            continue
        if finding.evidence_from == "image":
            if body.image_urls and fact.content_harm.images_assessed:
                yield finding
            continue
        for span in anchored_evidence_ranges(original, finding.excerpt):
            if not any(_quotation_only(original, span, q) for q in quoted):
                yield finding.model_copy(update={"excerpt": original[slice(*span)]})
                break


def _finding_reading(finding: HarmFinding, severe: bool) -> Reading | None:
    category, excerpt = finding.category, finding.excerpt
    if category in VIOLENCE:
        return THREAT
    if category == "exclusionary_rhetoric" and re.search(
        r"\b(?:immigra\w*|refugees?|migrants?|undocumented|muslims?|strangers?|community|residents)\b",
        finding.target or "", re.I,
    ):
        return EXCLUDE
    if category == "scapegoating" and COLLECTIVE_BLAME.search(excerpt) and BLAME_LANGUAGE.search(excerpt):
        return BLAME
    degrades = category == "hate_slur" or (category in {"dehumanization", "coded_hate"} and CONTEMPT.search(excerpt))
    if degrades:
        return DEGRADE if GROUP_REFERENCE.search(f"{excerpt} {finding.target or ''}") else ABUSE
    if category == "harassment_campaign" or (category in {"harassment", "extreme_hostility"} and PERSONAL_ATTACK.search(excerpt)):
        return ABUSE
    if severe and finding.target and category in {"coded_hate", "dog_whistle", "dehumanization"}:
        return DEGRADE
    if severe and finding.target and category in {"harassment", "extreme_hostility", "conspiratorial_targeting"}:
        return ABUSE
    return None


def _material_action(assertion: str, claim: SourcedClaim, fact: FactReview, body: ReviewRequest) -> str | None:
    if not assertion or fact.verdict in {"opinion", "satire"}:
        return None
    if not body.presidential_post and (SATIRE.search(claim.claim + " " + claim.explanation) or OPINION.search(claim.explanation)):
        return None
    if is_incidental(claim.claim, has_images=bool(body.image_urls)):
        return None
    for topic, action in PUBLIC_STAKES:
        if topic.search(assertion):
            if CAUSATION.search(assertion):
                return "Separate the documented contributing factors from any claim that one party caused the entire outcome."
            return action
    return None


def _truthfulness_sources(fact: FactReview, findings: list[HarmFinding]) -> dict[int, str]:
    if fact.verification_method != "web_sources" or not fact.sources_checked:
        return {}
    independent = set()
    for source in fact.sources:
        host = (urlsplit(source.url).hostname or "").lower()
        if not any(host == site or host.endswith("." + site) for site in POST_HOSTS):
            independent.add(source.url)
    if fact.evidence_audit or fact.evidence_quotes:
        audited = {record.url for record in fact.evidence_audit} & independent
        return {quote.claim_index: quote.source_url for quote in fact.evidence_quotes
                if quote.claim_index < len(fact.claims) and quote.source_url in audited
                and quote.source_url in fact.claims[quote.claim_index].source_urls}

    # Older checked results saved citations but no excerpt audit. An identified,
    # item-grounded information finding must independently link the claim and source.
    sources = {}
    for finding in findings:
        if finding.category not in INFORMATION_HARM or finding.confidence == "low":
            continue
        for index in finding.claim_indices:
            if index >= len(fact.claims):
                continue
            url = next((url for url in fact.claims[index].source_urls
                        if url in independent and url in finding.source_urls), None)
            if url:
                sources.setdefault(index, url)
    return sources


def christian_alignment(body: ReviewRequest, fact: FactReview) -> ChristianAlignment:
    signals = {}

    def add(reading, direction, excerpt, source, application, fact_source_url=None):
        key = (reading.behavior, direction, excerpt.casefold() if source == "reviewed_claim" else "")
        if key not in signals:
            signals[key] = ChristianObservation(trait=reading.trait, behavior=reading.behavior,
                direction=direction, excerpt=excerpt[:500], source=source, scripture=reading.scripture,
                application=application, fact_source_url=fact_source_url)

    text = clean_text(body.text)
    safety_context = SAFETY_CONTEXT.search(text)
    for line in text.splitlines():
        if line.lstrip().startswith(">"):
            continue
        for sentence in re.findall(r"[^.!?]+[.!?]*", QUOTED_TEXT.sub(lambda m: " " * len(m[0]), line)):
            sentence = sentence.strip()
            if not sentence or "?" in sentence or sentence not in line:
                continue
            for direction, reading, pattern in CUES:
                match = pattern.match(sentence)
                if match and not EXCEPTION.search(sentence[match.end():]) and not BOILERPLATE_THANKS.match(sentence):
                    action = (match.groupdict().get("action") or "").strip(".!? ").rstrip()
                    if reading in (FORGIVE, RETALIATE) and EXCEPTION.search(action):
                        continue
                    add(reading, direction, sentence, "text", reading.application.format(
                        action=action, quote=f"“{sentence.rstrip('.!?')[:180]}”"))
            if (safety_context and SAFETY_ACTION.search(sentence) and (match := PRECAUTION.search(sentence))
                    and not NEGATION.search(sentence[max(0, match.start() - 35):match.start()])):
                # Keep the action and stated condition together in the evidence.
                part = sentence[match.start():]
                if re.search(r"\buntil\s+\S", part, re.I):
                    condition = re.split(r"\buntil\s+", part, maxsplit=1, flags=re.I)[1].split(",", 1)[0].rstrip(". ")
                    reason = f"The writer describes delaying the action until {condition}."
                else:
                    reason = f"The writer describes a precaution in the words “{part.rstrip('.!?')[:180]}”."
                add(PROTECT, "supports", part, "text", f"{reason} {PROTECT.application}")

    findings = list(_grounded_findings(body, fact))
    severe = fact.content_harm.score >= 45
    for finding in findings:
        if reading := _finding_reading(finding, severe):
            rationale = re.split(r"\.\s+(?=This is a form of |The evidence does not establish )",
                                 finding.explanation, maxsplit=1, flags=re.I)[0]
            target = (finding.target or "the people addressed").split(" (", 1)[0].rstrip(". ")
            add(reading, "clashes", finding.excerpt, finding.evidence_from,
                f"{_period(rationale)} {reading.application.format(target=target)}")

    for index, url in _truthfulness_sources(fact, findings).items():
        claim = fact.claims[index]
        if claim.verdict != "disputed":
            continue
        assertion = clean_assertion(claim.claim)
        if action := _material_action(assertion, claim, fact, body):
            add(CORRECT, "clashes", assertion, "reviewed_claim", f"{_period(claim.explanation)} {action}", url)

    # Text cues and behavior readings precede additional individual claims.
    observations = list(signals.values())[:12]
    directions = {signal.direction for signal in signals.values()}
    verdict = "mixed" if len(directions) == 2 else "aligns" if "supports" in directions else "in_tension" if directions else "unclear"
    missing = "clashes" not in directions and any(
        f.status == "identified" and (f.category in VIOLENCE or severe and f.category in TARGETED)
        for f in fact.content_harm.findings
    )
    note = "The saved finding lacks a passage that can be confidently attributed or matched to a specific teaching." if missing else None
    return ChristianAlignment(verdict=verdict, signals=observations, rubric_version=RUBRIC_VERSION, evidence_note=note)
