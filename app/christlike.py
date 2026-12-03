"""Compare saved evidence with selected New Testament teachings."""
from __future__ import annotations

import re
from typing import NamedTuple
from urllib.parse import urlsplit

from .claim_context import PUBLIC_STAKES, is_incidental
from .review_assertions import clean_assertion
from .review_evidence import (
    TARGETED, VIOLENCE, attributable_assertion, attributable_findings, attributable_text, image_finding_speaker, unquoted_text,
)
from .review_models import (
    ChristianAlignment, ChristianObservation, FactReview, HarmFinding, ReviewRequest, ScriptureReference, SourcedClaim,
)
from .text import clean_text

RUBRIC_VERSION = "christian-alignment-v6"
COMMITMENT = r"(?:we (?:should|must|will|can|need to)|i will|let['’]s|please)\s+"
NEIGHBORS = r"(?:the (?:hungry|homeless|poor|sick|unhoused)|(?:hungry|unhoused) people|refugees|families in need)"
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
PUBLIC_RECORD = re.compile(
    r"\b(?:public assistance|welfare|snap benefits|open[- ]borders?|border (?:policy|security)|munitions|"
    r"(?:military|weapons?) (?:equipment|production)|midterms?|(?:house|senate) seats?|"
    r"carcinogens?|hazardous (?:material|stockpile)|lead[- ]azide|air monitoring|detonations?|public parks?|"
    r"(?:storm|flood) damage|flooding|department of the interior)\b", re.I,
)

COLLECTIVE_TARGETING = re.compile(
    r"\b(?:collective(?:ly)? (?:blam\w*|responsib\w*|threat|control)|(?:community|group) as a whole|"
    r"entire (?:community|religion|group)|blam\w* .{0,55} collectively|"
    r"pairs? foreign origin with|suspicion of .{0,35} as a group|"
    r"depict\w* .{0,45} as inherently|blam\w* .{0,35} as a group)\b", re.I,
)
HIDDEN_PLOT = re.compile(r"\b(?:conspir\w*|secret (?:plan|coordination|plot)|coordinated (?:plot|scheme)|collective malicious intent)\b", re.I)
SUMMARY_PUNISHMENT = re.compile(r"\b(?:extrajudicial|summarily executed|summary execution|without (?:a )?trial|make an example|for treason)\b", re.I)
MILITARY_FORCE = re.compile(r"\b(?:military (?:force|intervention)|overwhelming force|finish the war|continue (?:a|the) war)\b", re.I)
DISTORTED_RECORD = re.compile(
    r"\b(?:misrepresents?|mischaracteriz\w*|conflates?|out of context|cherry[- ]pick\w*|"
    r"(?:portrays?|frames?|presents?|treats?) .{3,100}? as (?:evidence|proof)|omits? (?:the |a )?(?:qualifier|qualification))\b", re.I,
)
INCOMPARABLE = re.compile(
    r"\b(?:different (?:populations|denominators|baselines|time periods)|no comparable (?:measure|baseline)|"
    r"false equivalence|not directly comparable|exceeds? what .{0,70}(?:monitoring|measurements?) (?:results )?establish)\b", re.I,
)
MISPLACED_BLAME = re.compile(
    r"\b(?:exclusive causal attribution|sole .{0,20}causation|other documented (?:causes|factors)|"
    r"(?:attribut\w*|blam\w*) .{0,100}(?:without establishing|omits? .{0,40}(?:history|causes)))\b", re.I,
)
EXISTENTIAL_RISK = re.compile(
    r"\b(?:(?:nation|country|america|united states) .{0,45}(?:destroyed|cease to exist|won['’]t survive)|"
    r"destroy(?:s|ing)? (?:our |the )?(?:country|nations?|america)|national (?:collapse|destruction))\b", re.I,
)
FEAR_APPEAL = re.compile(r"\b(?:fearmongering|stokes? fear|fuel fear|appeal to fear|fear of .{0,35}(?:collapse|destruction))\b", re.I)
HARMFUL_MOTIVE = re.compile(
    r"\b(?:(?:hop(?:e[ds]?|ing)|wish(?:es|ed|ing)?) for (?:a |the )?(?:bad outcome|disaster|failure)|"
    r"want(?:s|ed)? (?:our |the |this )?(?:nation|country|america) to (?:lose|fail|suffer))\b", re.I,
)
EVIDENCE_GAP = re.compile(
    r"^(?:no (?:available |retrieved |independent )?(?:evidence|source|record)|"
    r"(?:the )?(?:available |retrieved |supplied )?(?:sources?|evidence|records?) "
    r"(?:do(?:es)? not|did not|cannot|could not|fail(?:ed|s)? to) (?:establish|confirm|corroborate|verify|settle)|"
    r"(?:we |the review )?(?:could not|cannot|couldn['’]t) (?:verify|confirm|establish))[^.!?;]*[.!?]?$", re.I,
)


def scripture(reference: str, teaching: str) -> ScriptureReference:
    codes = {"Luke": "LUK", "Matthew": "MAT", "James": "JAS", "Ephesians": "EPH", "Philippians": "PHP",
             "1 Thessalonians": "1TH", "2 Timothy": "2TI", "John": "JHN", "Romans": "ROM", "1 Corinthians": "1CO"}
    book, chapter, verse = re.fullmatch(r"(.+) (\d+):(\d+).*", reference).groups()
    url = f"https://ebible.org/eng-web/{codes[book]}{int(chapter):02}.htm#V{verse}"
    return ScriptureReference(reference=reference, url=url, teaching=teaching)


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
NEIGHBOR = scripture("James 2:8–9", "James connects love of one's neighbor with a warning against showing partiality.")
DISCERNMENT = scripture("1 Thessalonians 5:21", "In his instructions about prophecy, Paul asks the community to test what it hears.")
FAIR_JUDGMENT = scripture("John 7:24", "When challenged over a Sabbath healing, Jesus calls for judging fairly beyond appearances.")
COURAGE = scripture("2 Timothy 1:7", "Timothy is encouraged to act with love and self-control in the face of fear.")
MOTIVES = scripture("1 Corinthians 4:5", "Paul cautions against presuming to know the hidden purposes of someone's heart.")
GRIEF = scripture("Romans 12:15", "Paul asks his readers to share both the joy and the grief of others.")
REPAYMENT = scripture("Romans 12:17", "Paul urges his readers to resist repaying evil with evil.")
PEACEMAKERS = scripture("Matthew 5:9", "In the Beatitudes, Jesus blesses those who make peace.")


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
STEREOTYPE = Reading("compassion", "Treating a community as collectively guilty", NEIGHBOR,
                     "James asks readers to judge the conduct of individuals fairly. Membership in the community does not establish responsibility.")
SCARE = Reading("care_for_vulnerable", "Appealing to fear of catastrophe", COURAGE,
                "The passage invites readers to weigh the actual danger with love and self-control before acting on fear.")
DISTORT = Reading("truthful_speech", "Giving a source a meaning it does not support", DISCERNMENT,
                  "Testing this account means comparing what the source actually says with the conclusion the post draws.")
COMPARE = Reading("truthful_speech", "Comparing evidence on unequal terms", FAIR_JUDGMENT,
                  "A fair comparison starts by asking who or what each figure measures and over what period.")
OVERSTATE = Reading("truthful_speech", "Claiming more certainty than the measurements allow", DISCERNMENT,
                    "Testing the claim means keeping the limits of the measurements attached to the result.")
IMPUTE = Reading("humility", "Assigning responsibility beyond the record", FAIR_JUDGMENT,
                 "A fair judgment distinguishes the person's documented part from other causes.")
SUSPECT = Reading("humility", "Presenting a hidden motive as a fact", MOTIVES,
                  "The saved review could not establish the motive attributed in these words. Paul cautions readers about claiming to know another person's intentions.")
PLOT = Reading("humility", "Attributing a hidden scheme to others", MOTIVES,
               "Paul's caution about hidden motives asks what evidence connects {target} to the alleged plan.")
LOYALTY = Reading("humility", "Making agreement a test of loyalty", FAIR_JUDGMENT,
                  "These words make disagreement itself evidence of disloyalty. Jesus' call to judge fairly leaves room to examine the reasons for dissent.")
REPEAT = Reading("truthful_speech", "Urging readers to spread a claim without checking it", DISCERNMENT,
                 "The appeal asks people to pass the message on while discouraging the scrutiny Paul calls for.")
PUNISH = Reading("mercy", "Calling for summary punishment", REPAYMENT,
                 "Paul's instruction challenges the demand to punish {target} before responsibility has been fairly established.")
ESCALATE = Reading("mercy", "Urging force to settle a dispute", PEACEMAKERS,
                   "Jesus' blessing of peacemakers invites readers to consider what a peaceful resolution would require for those affected.")
CONDOLE = Reading("compassion", "Offering condolences", GRIEF,
                  "The writer extends sympathy to {action}, sharing in another person's grief as Paul describes.")
MAKE_PEACE = Reading("mercy", "Appealing for an end to hostilities", PEACEMAKERS,
                     "The appeal to {action} seeks an end to fighting, a concrete expression of the peacemaking Jesus blesses.")


TEXT_RULES = (
    ("supports", HELP, COMMITMENT + r"(?P<action>(?:listen to|stand with|comfort|show compassion to)\s+"
                                  r"(?:those who are suffering|people who are hurting|people in pain|victims))\b"),
    ("supports", ADMIT, r"(?:i|we) (?:was wrong|were wrong|made a mistake|apologize(?:d)?|take responsibility)\b"),
    ("supports", FORGIVE, COMMITMENT + r"(?P<action>(?:forgive|love our enemies|show mercy to|extend mercy to|refuse to retaliate|oppose retaliation)\b[^;]*)"),
    ("supports", PROVIDE, COMMITMENT + r"(?P<action>(?:feed|shelter|welcome|care for|provide for|help|protect)\s+" + NEIGHBORS + r")\b"),
    ("supports", THANKS, r"(?:thank you|thanks|(?:i am|i['’]m|we are|we['’]re) (?:grateful|thankful))\s+"
                         r"(?:to\s+[^.!?]{3,120}\s+for\s+|for\s+)[^.!?]{4,}"),
    ("supports", CONDOLE, r"(?:(?:i|we) (?:offer|send|extend) )?(?:my|our) (?:deepest |heartfelt |sincere )?"
                          r"condolences to (?P<action>[^.!?;]{3,140})"),
    ("supports", MAKE_PEACE, r"(?:i|we) (?:urge|ask|call on) (?P<action>[^.!?;]{2,100} to "
                             r"(?:enter (?:peace talks|a ceasefire)|negotiate a ceasefire|end the fighting|cease hostilities))\b"),
    ("clashes", EXALT, r"(?:i|we) (?:never make mistakes|never apologize|cannot be wrong)\b|i alone can fix\b"),
    ("clashes", RETALIATE, COMMITMENT + r"(?P<action>(?:show no mercy|take revenge|get revenge|retaliate against)\b[^;]*)"),
    ("clashes", LOYALTY, r"(?:either )?you(?:['’]re| are) (?:either )?with us[, ]+or (?:you(?:['’]re| are) )?"
                         r"(?:against us|(?:a |an )?(?:traitor|enemy))\b|"
                         r"(?:anyone|everyone) who (?:disagrees with|questions|criticizes) .{1,90} is (?:a traitor|an enemy)\b"),
    ("clashes", REPEAT, r"(?:do not|don['’]t|never) (?:fact[- ]check|verify|check the evidence for) "
                        r"(?:this|it|the claim)\b.{0,45}\b(?:share|spread|repost|pass) (?:it|this)\b"),
    ("clashes", SCARE, r"(?:vote for|support) (?:me|us|our party)\b.{0,40}\bor (?:else )?"
                       r"(?:our |the |this )?(?:country|nation|america) (?:will (?:be destroyed|collapse|cease to exist)|won['’]t survive)\b"),
)
CUES = [(direction, reading, re.compile(pattern, re.I)) for direction, reading, pattern in TEXT_RULES]


def _period(text: str) -> str:
    return text.rstrip(".!? ") + "."


def _finding_reading(finding: HarmFinding, severe: bool) -> Reading | None:
    category, excerpt = finding.category, finding.excerpt
    if category in VIOLENCE:
        if SUMMARY_PUNISHMENT.search(f"{excerpt} {finding.explanation}"):
            return PUNISH
        if MILITARY_FORCE.search(f"{excerpt} {finding.explanation}"):
            return ESCALATE
        return THREAT
    if category == "exclusionary_rhetoric" and re.search(
        r"\b(?:immigra\w*|refugees?|migrants?|undocumented|muslims?|strangers?|community|residents)\b",
        finding.target or "", re.I,
    ):
        return EXCLUDE
    if category == "scapegoating" and COLLECTIVE_BLAME.search(excerpt) and BLAME_LANGUAGE.search(excerpt):
        return BLAME
    if (category in {"scapegoating", "coded_hate", "dog_whistle"} and finding.target
            and finding.confidence != "low" and COLLECTIVE_TARGETING.search(finding.explanation)):
        return STEREOTYPE
    if category == "conspiratorial_targeting" and finding.target and finding.confidence != "low" and HIDDEN_PLOT.search(finding.explanation):
        return PLOT
    degrades = category == "hate_slur" or (category in {"dehumanization", "coded_hate"} and CONTEMPT.search(excerpt))
    if degrades:
        return DEGRADE if GROUP_REFERENCE.search(f"{excerpt} {finding.target or ''}") else ABUSE
    if category == "harassment_campaign" or (category in {"harassment", "extreme_hostility"} and PERSONAL_ATTACK.search(excerpt)):
        return ABUSE
    if severe and finding.target and category in {"coded_hate", "dog_whistle", "dehumanization"}:
        return DEGRADE
    if severe and finding.target and category in {"harassment", "extreme_hostility"}:
        return ABUSE
    return None


def _material_action(assertion: str, claim: SourcedClaim, fact: FactReview, body: ReviewRequest, finding: HarmFinding | None = None) -> str | None:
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
    if PUBLIC_RECORD.search(assertion):
        return "Give readers the relevant public record and explain which parts of the assertion it can establish."
    if finding:
        context = f"{finding.excerpt} {finding.explanation} {claim.explanation}"
        if PUBLIC_RECORD.search(context) or any(topic.search(context) for topic, _ in PUBLIC_STAKES):
            return "Give readers the relevant public record and explain which parts of the assertion it can establish."
    return None


def _truthfulness_sources(fact: FactReview, findings: list[HarmFinding]) -> dict[int, list[str]]:
    if fact.verification_method != "web_sources" or not fact.sources_checked:
        return {}
    independent = set()
    for source in fact.sources:
        host = (urlsplit(source.url).hostname or "").lower()
        if not any(host == site or host.endswith("." + site) for site in POST_HOSTS):
            independent.add(source.url)
    audited = {record.url for record in fact.evidence_audit} & independent
    sources = {}
    for quote in fact.evidence_quotes:
        i, url = quote.claim_index, quote.source_url
        if i < len(fact.claims) and url in audited and url in fact.claims[i].source_urls and url not in sources.get(i, ()):
            sources.setdefault(i, []).append(url)
    # A later research pass can add an audit for one claim in an otherwise
    # legacy record. The evidentiary link is decided separately for each claim.
    excerpted = {quote.claim_index for quote in fact.evidence_quotes}
    for finding in findings:
        if finding.category not in INFORMATION_HARM or finding.confidence == "low":
            continue
        for index in finding.claim_indices:
            if index >= len(fact.claims) or index in excerpted:
                continue
            for url in fact.claims[index].source_urls:
                if url in independent and url in finding.source_urls and url not in sources.get(index, ()):
                    sources.setdefault(index, []).append(url)
    return sources


def _information_reading(finding: HarmFinding, claim: SourcedClaim) -> Reading | None:
    reason = finding.explanation
    if FEAR_APPEAL.search(reason) and EXISTENTIAL_RISK.search(finding.excerpt):
        return SCARE
    if DISTORTED_RECORD.search(reason):
        return DISTORT
    if MISPLACED_BLAME.search(reason) and re.search(r"\b(?:caus\w*|creat\w*|responsib\w*|blam\w*|hurt|delay\w*)\b", claim.claim, re.I):
        return IMPUTE
    if INCOMPARABLE.search(reason):
        return OVERSTATE if re.search(r"\b(?:monitoring|measurements?)\b", reason, re.I) else COMPARE
    return None


def _image_application(finding: HarmFinding, fact: FactReview, application: str) -> str:
    speaker = image_finding_speaker(finding, fact)
    return f"The shared image attributes these words to {speaker}. {application}" if speaker else application


def christian_alignment(body: ReviewRequest, fact: FactReview) -> ChristianAlignment:
    signals = {}
    text = clean_text(body.text)

    def add(reading, direction, excerpt, source, application, fact_source_url=None):
        key = (reading.behavior, direction, source, excerpt.casefold(), fact_source_url)
        if key not in signals:
            if source == "text" and attributable_text(text, excerpt) is False:
                return
            signals[key] = ChristianObservation(trait=reading.trait, behavior=reading.behavior,
                direction=direction, excerpt=excerpt[:500], source=source, scripture=reading.scripture,
                application=application, fact_source_url=fact_source_url)

    safety_context = SAFETY_CONTEXT.search(text)
    for line, visible in zip(text.splitlines(), unquoted_text(text).splitlines()):
        for sentence in re.findall(r"[^.!?]+[.!?]*", visible):
            sentence = sentence.strip()
            if not sentence or "?" in sentence or sentence not in line:
                continue
            for direction, reading, pattern in CUES:
                match = pattern.match(sentence)
                if match and not EXCEPTION.search(sentence[match.end():]) and not BOILERPLATE_THANKS.match(sentence):
                    action = (match.groupdict().get("action") or "").strip(".!? ").rstrip()
                    if reading in (FORGIVE, RETALIATE, CONDOLE) and EXCEPTION.search(action):
                        continue
                    if reading is CONDOLE and (PERSONAL_ATTACK.search(action) or not re.search(
                        r"\b(?:famil\w*|friends|loved ones|mourn\w*|bereaved|loss|parents)\b", action, re.I,
                    )):
                        continue
                    add(reading, direction, sentence, "text", reading.application.format(
                        action=action, quote=f"“{sentence.rstrip('.!?')[:180]}”"))
            motive = HARMFUL_MOTIVE.search(sentence)
            if (motive and not re.search(r"\b(?:not|never|says?|said|claims?|reported|denied|denies)\b", sentence[:motive.start()], re.I)
                    and any(c.verdict == "unverifiable" and HARMFUL_MOTIVE.search(c.claim) for c in fact.claims)):
                add(SUSPECT, "clashes", sentence, "text", SUSPECT.application)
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

    findings = list(attributable_findings(body, fact))
    severe = fact.content_harm.score >= 45
    sources = _truthfulness_sources(fact, findings)
    framed = set()
    for finding in findings:
        if finding.category in INFORMATION_HARM and finding.confidence != "low":
            # Mixed evidence can establish a specific distortion (a changed
            # denominator, for example). The mixed verdict alone cannot.
            for i in finding.claim_indices:
                url = next((source for source in finding.source_urls if source in sources.get(i, ())), None)
                if not url:
                    continue
                claim = fact.claims[i]
                reading = _information_reading(finding, claim)
                if (reading and claim.verdict in {"mixed", "disputed"}
                        and _material_action(clean_assertion(claim.claim), claim, fact, body, finding)):
                    reason = finding.explanation if len(finding.claim_indices) == 1 else claim.explanation
                    application = f"{_period(reason)} {reading.application}"
                    add(reading, "clashes", finding.excerpt, finding.evidence_from, _image_application(finding, fact, application), url)
                    framed.add(i)
            continue
        reading = _finding_reading(finding, severe)
        if reading:
            rationale = re.split(r"\.\s+(?=This is a form of |The evidence does not establish )",
                                 finding.explanation, maxsplit=1, flags=re.I)[0]
            target = (finding.target or "the people addressed").split(" (", 1)[0].rstrip(". ")
            application = f"{_period(rationale)} {reading.application.format(target=target)}"
            add(reading, "clashes", finding.excerpt, finding.evidence_from, _image_application(finding, fact, application))

    for index, urls in sources.items():
        claim = fact.claims[index]
        if claim.verdict != "disputed" or index in framed or EVIDENCE_GAP.fullmatch(claim.explanation.strip()):
            continue
        assertion = clean_assertion(claim.claim)
        linked = next((f for f in findings if f.category in INFORMATION_HARM and index in f.claim_indices), None)
        action = _material_action(assertion, claim, fact, body, linked)
        if action and attributable_assertion(assertion, body, fact, linked is not None):
            reading = SCARE if EXISTENTIAL_RISK.search(assertion) and FEAR_APPEAL.search(claim.explanation) else CORRECT
            application = f"{_period(claim.explanation)} {reading.application or action}"
            if not text.strip() and body.image_urls:
                application = "The reviewed assertion comes from the shared image. " + application
            add(reading, "clashes", assertion, "reviewed_claim", application, urls[0])

    # Text cues and behavior readings precede additional individual claims.
    observations = list(signals.values())[:12]
    directions = {signal.direction for signal in signals.values()}
    if len(directions) == 2 and len({s.direction for s in observations}) == 1:
        observations[-1] = next(s for s in signals.values() if s.direction != observations[0].direction)
    verdict = "mixed" if len(directions) == 2 else "aligns" if "supports" in directions else "in_tension" if directions else "unclear"
    missing = "clashes" not in directions and any(
        f.status == "identified" and (f.category in VIOLENCE or severe and f.category in TARGETED)
        for f in fact.content_harm.findings
    )
    note = "The saved finding lacks a passage that can be confidently attributed or matched to a specific teaching." if missing else None
    return ChristianAlignment(verdict=verdict, signals=observations, rubric_version=RUBRIC_VERSION, evidence_note=note)
