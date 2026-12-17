"""Compare attributable conduct in a saved review with biblical teachings."""
from __future__ import annotations

import re
from typing import NamedTuple
from urllib.parse import urlsplit

from .claim_context import is_incidental
from .models import HarmLevelName
from .review_assertions import clean_assertion
from .review_evidence import (
    TARGETED, VIOLENCE, attributable_assertion, attributable_findings, attributable_posture, attributable_text,
    image_finding_speaker, unquoted_text,
)
from .review_models import (
    ChristianAlignment, ChristianObservation, FactReview, HarmFinding, ReviewRequest, RhetoricalPosture,
    ScriptureReference, SourcedClaim,
)
from .text import clean_text, unique_evidence_range

RUBRIC_VERSION = "christian-alignment-v10"
COMMITMENT = r"(?:we (?:should|must|will|can|need to)|i will|let['’]s|please)\s+"
NEIGHBORS = r"(?:the (?:hungry|homeless|poor|sick|unhoused)|(?:hungry|unhoused) people|refugees|families in need)"
NEGATION = re.compile(r"\b(?:not|never|didn['’]t|haven['’]t)\b", re.I)
EXCEPTION = re.compile(r"\b(?:but|unless|except|not|never)\b", re.I)
BOILERPLATE_THANKS = re.compile(r"^(?:thank you|thanks) for (?:your (?:attention|support|time|interest)|reading)\b", re.I)
SPECIFIC_THANKS = re.compile(
    r"\b(?:thank(?:s|ful)?|grateful|gratitude|credit (?:goes|belongs|is due) to|give credit to)\b"
    r"[^!?;\n]{0,130}\bfor\s+[^.!?]{4,}", re.I,
)
GENERIC_THANKS = re.compile(
    r"\bfor (?:nothing|the update|(?:your |the )?(?:help|feedback|support|attention|time|interest))\s*[.!?]*$",
    re.I,
)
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
PEOPLE_AT_RISK = r"(?:the )?(?:public|residents|people|children|families|workers|civilians|patients)"
PROTECTIVE_ACTION = re.compile(
    r"\b(?:evacuat\w*|seek shelter|avoid the area|controlled (?:one|operation|release|demolition)|"
    rf"(?:protect|safeguard) {PEOPLE_AT_RISK}|keep {PEOPLE_AT_RISK} safe|"
    r"(?:prevent|reduce|avoid) (?:the )?(?:injur\w*|deaths?|loss of life|risk to (?:people|life)))\b", re.I,
)
SATIRE = re.compile(r"\b(?:satir(?:e|ical)|parody|obvious joke|meme caption|joking|obviously humorous)\b", re.I)
OPINION = re.compile(
    r"\b(?:rhetorical (?:hyperbole|exaggeration)|subjective opinion|vague prediction|"
    r"unverifiable (?:opinion|attribution)|speculation about what .{0,40} thinks)\b", re.I
)
INFORMATION_HARM = {"misinformation", "disinformation"}
POST_HOSTS = ("truthsocial.com", "trumpstruth.org")

COLLECTIVE_TARGETING = re.compile(
    r"\b(?:collective(?:ly)? (?:blam\w*|responsib\w*|threat|control)|(?:community|group) as a whole|"
    r"entire (?:community|religion|group)|blam\w* .{0,55} collectively|"
    r"pairs? foreign origin with|suspicion of .{0,35} as a group|"
    r"depict\w* .{0,45} as inherently|blam\w* .{0,35} as a group)\b", re.I,
)
TURN_AWAY = re.compile(
    r"\b(?:expel\w*|expulsion|exclud\w*|exclusion|deport\w*|banish\w*|"
    r"(?:turn|send) .{1,65} away|(?:throw|thrown|keep|drive|kick) .{0,65}\bout|"
    r"bar(?:s|red|ring)? .{1,55} from|(?:cannot|can['’]t|must not) stay)\b", re.I,
)
DESCRIBED_CONTEMPT = re.compile(r"\b(?:humiliat\w*|demean\w*|dehumaniz\w*|ridicul\w*|belittl\w*|slurs?|personal (?:attack|insult)|derogatory (?:language|term|label))\b", re.I)
POVERTY_CONTEMPT = re.compile(
    r"\b(?:mocks?|demean\w*|ridicul\w*|belittl\w*|derid\w*)\b.{0,60}\b(?:for|because of) "
    r"(?:their |being |living in |needing )?(?:poverty|poor|homeless\w*|public assistance|food assistance)\b", re.I,
)
HIDDEN_PLOT = re.compile(r"\b(?:conspir\w*|secret (?:plan|coordination|plot)|coordinated (?:plot|scheme)|collective malicious intent)\b", re.I)
SUMMARY_PUNISHMENT = re.compile(r"\b(?:extrajudicial|summarily executed|summary execution|without (?:a )?trial|make an example|for treason)\b", re.I)
MILITARY_FORCE = re.compile(r"\b(?:military (?:force|intervention)|overwhelming force|finish the war|continue (?:a|the) war)\b", re.I)
DISTORTED_RECORD = re.compile(
    r"\b(?:misrepresents?|mischaracteriz\w*|conflates?|out of context|cherry[- ]pick\w*|"
    r"(?:portrays?|frames?|presents?|treats?) .{3,100}? as (?:evidence|proof)|omits? (?:the |a )?(?:qualifier|qualification))\b", re.I,
)
NARROWER_FINDING = re.compile(
    r"\b(?:supports?|establishes?|documents?|confirms?|substantiates?) (?:only )?(?:a |the )?(?:much )?narrower "
    r"(?:account|claim|conclusion|finding|statement|result|scope)\b[^.!?\n]{0,120}\b(?:not|rather than|but does not) "
    r"(?:a |the )?(?:broader|wider|comprehensive|general|universal|overall|full|blanket)\b", re.I,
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
    r"^(?:no (?:(?:available|retrieved|independent|credible|reliable|official|public|supporting|corroborating) )*(?:evidence|sources?|records?)|"
    r"(?:the )?(?:(?:available|retrieved|independent|supplied|public|official) )*(?:sources?|evidence|records?) "
    r"(?:do(?:es)? not|did not|cannot|could not|fail(?:ed|s)? to) (?:establish|confirm|corroborate|verify|settle)|"
    r"(?:we |the review )?(?:could not|cannot|couldn['’]t) (?:verify|confirm|establish))[^.!?;]*[.!?]?$", re.I,
)
ABSOLUTE_AUTHORITY = re.compile(r"\b(?:absolute|unreviewable|unlimited|unchecked) (?:right|authority|power)\b", re.I)
OVERSIGHT_DENIED = re.compile(
    r"\b(?:without|beyond|exempt from|immune from|reject\w*) (?:any |all )?"
    r"(?:(?:judicial|legislative|congressional|independent|external) )?(?:oversight|review|scrutiny)\b", re.I,
)


def scripture(reference: str, teaching: str) -> ScriptureReference:
    codes = {"Luke": "LUK", "Matthew": "MAT", "Ephesians": "EPH", "Philippians": "PHP", "Ezekiel": "EZK",
             "Deuteronomy": "DEU", "Proverbs": "PRO", "Exodus": "EXO", "1 Thessalonians": "1TH",
             "2 Timothy": "2TI", "John": "JHN", "Romans": "ROM"}
    book, chapter, verse = re.fullmatch(r"(.+) (\d+):(\d+).*", reference).groups()
    url = f"https://ebible.org/eng-web/{codes[book]}{int(chapter):02}.htm#V{verse}"
    return ScriptureReference(reference=reference, url=url, teaching=teaching)


SAMARITAN = scripture("Luke 10:33–37", "In the Good Samaritan parable, a traveler shows compassion by tending to an injured stranger.")
HUMILITY = scripture("Luke 18:9–14", "Jesus contrasts self-exaltation and contempt with a person who acknowledges his own faults.")
MERCY = scripture("Luke 6:27–28, 36–37", "Jesus calls for kindness toward enemies, mercy toward others, and forgiveness.")
CARE = scripture("Matthew 25:35–40", "Jesus describes feeding the hungry, welcoming strangers, and caring for those in need as service to him.")
DIGNITY = scripture("Matthew 5:22", "In the Sermon on the Mount, Jesus treats contemptuous name-calling as a serious wrong.")
SPEECH = scripture("Ephesians 4:29", "Paul calls for speech that builds up the people who hear it.")
TRUTH = scripture("Ephesians 4:25", "Paul calls on people to put away falsehood and speak truthfully to their neighbors.")
GRATITUDE = scripture("1 Thessalonians 5:18", "Paul urges his readers to give thanks in all circumstances.")
SAFETY = scripture("Philippians 2:4", "Paul asks his readers to take an interest in other people's welfare.")
DISCERNMENT = scripture("1 Thessalonians 5:21", "In his instructions about prophecy, Paul asks the community to test what it hears.")
FAIR_JUDGMENT = scripture("John 7:24", "When challenged over a Sabbath healing, Jesus calls for judging fairly beyond appearances.")
COURAGE = scripture("2 Timothy 1:7", "Timothy is encouraged to act with love and self-control in the face of fear.")
GRIEF = scripture("Romans 12:15", "Paul asks his readers to share both the joy and the grief of others.")
REPAYMENT = scripture("Romans 12:17", "Paul urges his readers to resist repaying evil with evil.")
PEACEMAKERS = scripture("Matthew 5:9", "In the Beatitudes, Jesus blesses those who make peace.")
WELCOME = scripture("Matthew 25:35", "Jesus counts receiving a stranger among the acts of care done for him.")
RESPONSIBILITY = scripture("Ezekiel 18:20", "Ezekiel rejects assigning one family member the guilt of another.")
JUSTICE = scripture("Deuteronomy 24:17", "Israel is commanded to protect access to justice for foreigners and the fatherless.")
REPLY = scripture("Proverbs 15:1", "The proverb observes how the way a person answers can calm or aggravate anger.")
REPORT = scripture("Exodus 23:1", "The command about witnesses forbids passing on a false report.")
COUNSEL = scripture("Proverbs 15:22", "The proverb commends taking counsel when making plans.")
GUIDANCE = scripture("Proverbs 11:14", "The proverb connects a nation's welfare with leadership that takes advice from many people.")
PRAISE = scripture("Proverbs 27:2", "The proverb asks a person to leave praise for their work to others.")
PRIDE = scripture("Proverbs 16:18", "The proverb warns of the danger in pride and an inflated view of oneself.")
NEED = scripture("Proverbs 14:31", "The proverb connects the treatment of poor people with how their Maker is honored.")
SHARE = scripture("Luke 3:11", "John the Baptist tells people with spare clothing or food to share with those who lack it.")
HEARING = scripture("Proverbs 18:13", "The proverb warns against reaching an answer before hearing someone out.")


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
EXALT = Reading("humility", "Claiming personal infallibility", PRIDE,
                "Claiming an exemption from ordinary human limits runs into the proverb's warning about pride.")
ELEVATE = Reading("humility", "Elevating oneself above others", PRIDE,
                 "The proverb asks the speaker to consider the limits of this claim to personal greatness.")
RETALIATE = Reading("mercy", "Calling for retaliation", MERCY,
                    "The appeal to {action} conflicts with Jesus' teaching on treating enemies. Seek accountability while refusing retaliation.")
THANKS = Reading("humility", "Giving specific thanks", GRATITUDE,
                 "The words {quote} give credit for something the writer received or benefited from, putting Paul's call to give thanks into practice.")
PROTECT = Reading("care_for_vulnerable", "Describing a public-safety precaution", SAFETY,
                  "Giving those exposed to the risk this consideration reflects Paul's teaching.")
THREAT = Reading("mercy", "Promoting violence or intimidation", MERCY,
                 "Jesus' teaching points toward protecting {target} and seeking accountability without intimidation or revenge.")
DEGRADE = Reading("compassion", "Degrading people or groups", DIGNITY,
                  "Jesus warns that an insult can deny someone the dignity owed to a neighbor.")
ABUSE = Reading("compassion", "Targeted contempt or harassment", SPEECH,
                "Paul’s call to build others up leaves room to criticize someone’s actions without ridiculing the person.")
EXCLUDE = Reading("care_for_vulnerable", "Turning people away as outsiders", WELCOME,
                  "Jesus' teaching points toward considering what the proposed treatment would mean for {target}, including people who need welcome or care.")
BLAME = Reading("humility", "Assigning blanket blame", FAIR_JUDGMENT,
                "Jesus' teaching points toward examining everyone's actual responsibilities before assigning the consequences to {target}.")
CORRECT = Reading("truthful_speech", "An assertion contradicted by evidence", TRUTH,
                  "Speaking truthfully to readers here means giving them the correction the source documents.")
STEREOTYPE = Reading("compassion", "Treating a community as collectively guilty", RESPONSIBILITY,
                     "Ezekiel's account of individual responsibility challenges making {target} answer for someone else's actions.")
SCARE = Reading("care_for_vulnerable", "Appealing to fear of catastrophe", COURAGE,
                "The passage invites readers to weigh the actual danger with love and self-control before acting on fear.")
DISTORT = Reading("truthful_speech", "Giving a source a meaning it does not support", DISCERNMENT,
                  "Testing this account means comparing what the source actually says with the conclusion the post draws.")
COMPARE = Reading("truthful_speech", "Comparing evidence on unequal terms", DISCERNMENT,
                  "A fair comparison starts by asking who or what each figure measures and over what period.")
OVERSTATE = Reading("truthful_speech", "Claiming more certainty than the measurements allow", DISCERNMENT,
                    "Testing the claim means keeping the limits of the measurements attached to the result.")
IMPUTE = Reading("humility", "Assigning responsibility beyond the record", FAIR_JUDGMENT,
                 "A fair judgment distinguishes the person's documented part from other causes.")
SUSPECT = Reading("humility", "Presenting a hidden motive as a fact", FAIR_JUDGMENT,
                  "The saved review could not establish the motive attributed in these words. Fair judgment requires evidence for such an accusation.")
PLOT = Reading("humility", "Attributing a hidden scheme to others", FAIR_JUDGMENT,
               "Fair judgment calls for evidence connecting {target} to the alleged plan.")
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
DENY_JUSTICE = Reading("care_for_vulnerable", "Denying equal access to justice", JUSTICE,
                       "Deuteronomy asks whether {target} will receive a fair hearing.")
PROVOKE = Reading("compassion", "Using insults to provoke a response", REPLY,
                 "The proverb asks what a harsh reply will do to the exchange with {target}.")
RUMOR = Reading("truthful_speech", "Passing on a documented false report", REPORT,
                "The instruction in Exodus applies to the act of circulating this contradicted report.")
REJECT_COUNSEL = Reading("humility", "Dismissing counsel", COUNSEL,
                         "The refusal to hear counsel closes off the scrutiny the proverb values.")
UNCHECKED = Reading("humility", "Claiming power beyond oversight", GUIDANCE,
                    "The claim to exclusive authority leaves little room for the guidance the proverb values.")
BOAST = Reading("humility", "Taking personal credit", PRAISE,
                "The writer claims the praise that the proverb leaves to other people.")
OPPRESS = Reading("care_for_vulnerable", "Demeaning people in need", NEED,
                  "The treatment proposed for {target} runs against the proverb's call to honor people in need.")
WITHHOLD = Reading("care_for_vulnerable", "Withholding basic necessities", SHARE,
                   "John's instruction asks how people with enough might provide basic necessities for {target}.")
PREJUDGE = Reading("humility", "Reaching a verdict before hearing the evidence", HEARING,
                   "The proverb calls for hearing the evidence before passing judgment on {target}.")
PRESUME = Reading("humility", "Presuming guilt", FAIR_JUDGMENT,
                  "Jesus' call for fair judgment asks what evidence actually connects {target} to the accusation.")

# The review identifies the act in context. Each act has a fixed, verified
# passage, so neither the topic nor a model-generated verse determines the card.
CLASHING_POSTURES = {
    "deny_welcome": EXCLUDE, "collective_blame": STEREOTYPE, "deny_equal_justice": DENY_JUSTICE,
    "targeted_contempt": ABUSE, "name_calling": DEGRADE, "provoke_with_insults": PROVOKE,
    "contradict_record": CORRECT, "distort_record": DISTORT, "spread_false_report": RUMOR,
    "reject_counsel": REJECT_COUNSEL, "claim_unchecked_power": UNCHECKED,
    "self_praise": BOAST, "self_exaltation": ELEVATE,
    "demean_people_in_need": OPPRESS, "withhold_basic_needs": WITHHOLD,
    "presume_guilt": PRESUME, "judge_without_listening": PREJUDGE, "promote_violence": THREAT,
}
CONSTRUCTIVE_POSTURES = {
    "meet_concrete_need": PROVIDE, "offer_compassion": HELP, "show_mercy": FORGIVE, "admit_fault": ADMIT,
    "give_credit": THANKS, "seek_peace": MAKE_PEACE, "offer_condolences": CONDOLE, "take_safety_precaution": PROTECT,
}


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
    ("clashes", BOAST, r"(?:i (?:alone deserve|take) (?:all|sole) (?:the )?credit|"
                       r"(?:no one|nobody) (?:else )?has (?:ever )?(?:done|achieved|accomplished) (?:as much|more) (?:as|than) (?:me|i have))\b"),
    ("clashes", UNCHECKED, r"(?:i (?:answer to no one|can do whatever i want as president)|"
                           r"(?:no (?:judge|court)|neither congress nor the courts) (?:can|may) (?:review|overrule|question) my decisions?)\b"),
    ("clashes", REJECT_COUNSEL, r"i (?:refuse to (?:hear|take) (?:any |their )?(?:advice|counsel)|"
                               r"(?:have no need for|do not need) (?:anyone['’]s |any )?(?:advice|counsel))\b"),
    ("clashes", WITHHOLD, r"(?:let|leave) (?P<target>the (?:hungry|homeless|poor)|(?:hungry|homeless|unhoused) families) "
                         r"(?:starve|go hungry|freeze|fend for themselves)\b"),
    ("clashes", PREJUDGE, r"i (?:don['’]t|do not) need (?:to hear (?:the|any) evidence|any evidence) to know "
                         r"(?P<target>[\w '’-]{1,70}?) (?:is|are) guilty\b"),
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


def _only_missing_evidence(explanation: str) -> bool:
    sentences = re.split(r"(?<=[.!?])\s+", explanation.strip())
    return all(EVIDENCE_GAP.fullmatch(sentence) for sentence in sentences)


def _finding_reading(finding: HarmFinding) -> Reading | None:
    category, excerpt = finding.category, finding.excerpt
    if category in VIOLENCE:
        if SUMMARY_PUNISHMENT.search(f"{excerpt} {finding.explanation}"):
            return PUNISH
        if MILITARY_FORCE.search(f"{excerpt} {finding.explanation}"):
            return ESCALATE
        return THREAT
    if not finding.target or finding.confidence == "low":
        return None
    if category in TARGETED and POVERTY_CONTEMPT.search(finding.explanation):
        return OPPRESS
    if category == "exclusionary_rhetoric":
        if re.search(r"\b(?:withhold\w*|den(?:y|ies|ying)|depriv\w*)\b.{0,65}\b(?:food|shelter|basic necessities)\b", finding.explanation, re.I):
            return WITHHOLD
        if re.search(r"\b(?:den(?:y|ies|ying)|depriv\w*|strip\w*)\b.{0,65}\b(?:due process|legal protection|fair hearing|access to justice)\b", finding.explanation, re.I):
            return DENY_JUSTICE
        return EXCLUDE if TURN_AWAY.search(f"{excerpt} {finding.explanation}") else None
    if category in {"scapegoating", "coded_hate", "dog_whistle"} and COLLECTIVE_TARGETING.search(finding.explanation):
        return STEREOTYPE
    if category == "scapegoating" and COLLECTIVE_BLAME.search(excerpt) and BLAME_LANGUAGE.search(excerpt):
        return BLAME
    if category == "conspiratorial_targeting" and HIDDEN_PLOT.search(finding.explanation):
        return PLOT
    degrades = category == "hate_slur" or (category in {"dehumanization", "coded_hate"} and CONTEMPT.search(excerpt))
    if degrades:
        return DEGRADE if GROUP_REFERENCE.search(f"{excerpt} {finding.target}") else ABUSE
    if category == "harassment_campaign" or (category in {"harassment", "extreme_hostility"} and PERSONAL_ATTACK.search(excerpt)):
        return ABUSE
    if DESCRIBED_CONTEMPT.search(finding.explanation):
        if category in {"coded_hate", "dog_whistle", "dehumanization"}:
            return DEGRADE
        if category in {"harassment", "extreme_hostility"}:
            return ABUSE
    return None


def _substantive_claim(claim: SourcedClaim, fact: FactReview, body: ReviewRequest) -> bool:
    if fact.verdict in {"opinion", "satire"} or is_incidental(claim.claim, has_images=bool(body.image_urls)):
        return False
    return body.presidential_post or not (
        SATIRE.search(claim.claim + " " + claim.explanation) or OPINION.search(claim.explanation)
    )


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
    for note in fact.claim_research:
        if note.rebuttal and note.claim_index in sources:
            # The baseline can be true. Only a counter-finding establishes
            # the discrepancy with the post's framing.
            sources[note.claim_index] = [p.source_url for p in note.rebuttal.counter_context
                                          if p.source_url in sources[note.claim_index]]
    return {i: urls for i, urls in sources.items() if urls and i not in fact.context_claim_indices}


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


def _image_application(finding: HarmFinding | RhetoricalPosture, fact: FactReview, application: str) -> str:
    speaker = image_finding_speaker(finding, fact)
    return f"The shared image attributes these words to {speaker}. {application}" if speaker else application


# A recurring endorsement pairs two labels, then names the candidate in the next
# sentence. The review's target can instead be the people those labels describe.
CAMPAIGN_LABELS = re.compile(
    r"\b(?P<label>Men) playing in Women['’]s Sports,\s+(?:and\s+)?(?:the\s+)?"
    r"Transgender Mutil(?:iz)?ation of your Children\b", re.I,
)
CANDIDATE_SENTENCE = re.compile(
    r"(?:, and wants to take away your Guns)?[.!]\s+"
    r"(?P<attack>(?P<name>[\w’'-]+(?: [\w’'-]+){1,5}) is Reckless, Radical, and Dangerous)\b", re.I,
)


def _endorsement_conduct(text: str, excerpt: str) -> str | None:
    labels = CAMPAIGN_LABELS.search(excerpt)
    if not labels:
        return None
    span = unique_evidence_range(text, labels.group())
    candidate = CANDIDATE_SENTENCE.match(text, span[1]) if span else None
    if not candidate or not attributable_text(text, candidate["attack"]):
        return None
    return (
        f"In criticizing {candidate['name']}, Trump appears to describe transgender women and girls in sports "
        f"as “{labels['label']}” and warns of harm to children. "
        "The passage names no eligibility rule or medical treatment."
    )


def _posture_citation(posture: RhetoricalPosture, excerpt: str, body: ReviewRequest, fact: FactReview,
                      sources: dict[int, list[str]], findings: list[HarmFinding]) -> str | None:
    i = posture.claim_index
    if i not in sources:
        return None
    claim = fact.claims[i]
    verdicts = {"mixed", "disputed"} if posture.act == "distort_record" else {"disputed"}
    if claim.verdict not in verdicts or not _substantive_claim(claim, fact, body) or _only_missing_evidence(claim.explanation):
        return None
    for finding in findings:
        if (i in finding.claim_indices and finding.evidence_from == posture.evidence_from
                and (excerpt.casefold() in finding.excerpt.casefold() or finding.excerpt.casefold() in excerpt.casefold())):
            return next((url for url in sources[i] if url in finding.source_urls), sources[i][0])
    # A post may contain multiple sourced claims. Require this excerpt to
    # anchor the particular claim whose correction is being used.
    if attributable_assertion(clean_assertion(claim.claim), body.model_copy(update={"text": excerpt}), fact, False):
        return sources[i][0]
    return None


def _specific_thanks(excerpt: str) -> bool:
    thanks = SPECIFIC_THANKS.search(excerpt)
    return bool(thanks and not NEGATION.search(excerpt[:thanks.start()])
                and not BOILERPLATE_THANKS.match(excerpt) and not GENERIC_THANKS.search(excerpt)
                and not PERSONAL_ATTACK.search(excerpt) and not CONTEMPT.search(excerpt))


def _supports_posture(reading: Reading, excerpt: str, text: str) -> bool:
    if reading is THANKS:
        return _specific_thanks(excerpt)
    if reading is PROTECT:
        action = PRECAUTION.search(excerpt) or PROTECTIVE_ACTION.search(excerpt)
        if not action or NEGATION.search(excerpt[max(0, action.start() - 35):action.start()]):
            return False
        if action.group().lower().startswith("controlled "):
            return bool(SAFETY_CONTEXT.search(text) or SAFETY_CONTEXT.search(excerpt))
    return True


def christian_alignment(body: ReviewRequest, fact: FactReview, *, harm_level: HarmLevelName | None = None) -> ChristianAlignment:
    signals = {}
    text = clean_text(body.text)
    findings = list(attributable_findings(body, fact))
    sources = _truthfulness_sources(fact, findings)
    framed = set()

    def add(reading, direction, excerpt, source, application, fact_source_url=None, conduct=None):
        key = (reading.behavior, direction, source, excerpt.casefold(), fact_source_url)
        if key not in signals:
            if source == "text" and attributable_text(text, excerpt) is False:
                return
            if reading is ABUSE and body.presidential_post and source == "text":
                if campaign := _endorsement_conduct(text, excerpt):
                    conduct = campaign
                    application = (f"{conduct} Paul’s call to build others up means explaining the policy dispute "
                                   "without demeaning the people it affects.")
            signals[key] = ChristianObservation(trait=reading.trait, behavior=reading.behavior,
                direction=direction, excerpt=excerpt[:500], source=source, scripture=reading.scripture,
                application=application, fact_source_url=fact_source_url, conduct=conduct)

    for posture in fact.rhetorical_postures or ():
        excerpt = attributable_posture(posture, body, fact, findings)
        if not excerpt:
            continue
        reading = CLASHING_POSTURES.get(posture.act) or CONSTRUCTIVE_POSTURES[posture.act]
        if not _supports_posture(reading, excerpt, text):
            continue
        if posture.act == "promote_violence":
            finding = next((f for f in findings if f.category in VIOLENCE
                            and f.evidence_from == posture.evidence_from and f.excerpt == excerpt), None)
            if finding:
                reading = _finding_reading(finding) or reading
        targeted = reading in (ABUSE, DEGRADE) or "{target}" in reading.application
        if targeted and not posture.target:
            continue
        direction = "clashes" if posture.act in CLASHING_POSTURES else "supports"
        url = None
        basis = _period(posture.conduct)
        if posture.act in {"contradict_record", "distort_record", "spread_false_report"}:
            url = _posture_citation(posture, excerpt, body, fact, sources, findings)
            if not url:
                continue
            framed.add(posture.claim_index)
            correction = _period(fact.claims[posture.claim_index].explanation)
            if correction.casefold() != basis.casefold():
                basis += " " + correction
        bridge = reading.application.format(target=posture.target) if targeted else reading.scripture.teaching
        application = f"{basis} {bridge}"
        add(reading, direction, excerpt, posture.evidence_from, _image_application(posture, fact, application), url, posture.conduct)

    # The overall grade includes factuality risk. It can prioritize a documented
    # conflict, but cannot establish a conflict on its own.
    serious = (harm_level or fact.content_harm.level) in {"high", "critical"}
    reviewed_clashes = [s for s in signals.values() if s.direction == "clashes"]
    reviewed_lead = None
    if reviewed_clashes:
        reviewed_lead = reviewed_clashes[0] if serious else next(iter(signals.values()))
    legacy = fact.rhetorical_postures is None

    safety_context = SAFETY_CONTEXT.search(text)
    lines = zip(text.splitlines(), unquoted_text(text).splitlines()) if legacy else ()
    for line, visible in lines:
        for sentence in re.findall(r"[^.!?]+[.!?]*", visible):
            sentence = sentence.strip()
            if not sentence or "?" in sentence or sentence not in line:
                continue
            for direction, reading, pattern in CUES:
                match = pattern.match(sentence)
                if match and not EXCEPTION.search(sentence[match.end():]):
                    action = (match.groupdict().get("action") or "").strip(".!? ").rstrip()
                    if reading in (FORGIVE, RETALIATE, CONDOLE) and EXCEPTION.search(action):
                        continue
                    if reading is THANKS and not _specific_thanks(sentence):
                        continue
                    if reading is CONDOLE and (PERSONAL_ATTACK.search(action) or not re.search(
                        r"\b(?:famil\w*|friends|loved ones|mourn\w*|bereaved|loss|parents)\b", action, re.I,
                    )):
                        continue
                    add(reading, direction, sentence, "text", reading.application.format(
                        action=action, quote=f"“{sentence.rstrip('.!?')[:180]}”", target=match.groupdict().get("target")))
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

    severe = fact.content_harm.score >= 45
    for finding in findings:
        if finding.category in INFORMATION_HARM and finding.confidence != "low":
            # Mixed evidence can establish a specific distortion (a changed
            # denominator, for example). The mixed verdict alone cannot.
            for i in finding.claim_indices:
                if i in framed:
                    continue
                url = next((source for source in finding.source_urls if source in sources.get(i, ())), None)
                if not url:
                    continue
                claim = fact.claims[i]
                reading = _information_reading(finding, claim)
                if (reading and claim.verdict in {"mixed", "disputed"}
                        and _substantive_claim(claim, fact, body) and not _only_missing_evidence(claim.explanation)):
                    reason = finding.explanation if len(finding.claim_indices) == 1 else claim.explanation
                    application = f"{_period(reason)} {reading.application}"
                    add(reading, "clashes", finding.excerpt, finding.evidence_from, _image_application(finding, fact, application), url, reason)
                    framed.add(i)
            continue
        reading = _finding_reading(finding)
        # A targeted insult often has both a specific reviewed posture and a
        # broader harm label. Keep one reading of that same act.
        if reading and finding.category in TARGETED and any(
            s.source == finding.evidence_from and s.trait == reading.trait
            and (finding.excerpt in s.excerpt or s.excerpt in finding.excerpt) for s in reviewed_clashes
        ):
            continue
        if reading:
            rationale = re.split(r"\.\s+(?=This is a form of |The evidence does not establish )",
                                 finding.explanation, maxsplit=1, flags=re.I)[0]
            target = (finding.target or "the people addressed").split(" (", 1)[0].rstrip(". ")
            application = f"{_period(rationale)} {reading.application.format(target=target)}"
            add(reading, "clashes", finding.excerpt, finding.evidence_from, _image_application(finding, fact, application), conduct=rationale)

    for index, urls in sources.items():
        claim = fact.claims[index]
        if index in framed or _only_missing_evidence(claim.explanation):
            continue
        if claim.verdict == "mixed":
            # A scope correction needs an audited passage for this exact claim.
            # A shared link alone can support other findings in older records.
            urls = [q.source_url for q in fact.evidence_quotes if q.claim_index == index and q.source_url in urls]
            if not urls or not NARROWER_FINDING.search(claim.explanation):
                continue
        elif claim.verdict != "disputed":
            continue
        assertion = clean_assertion(claim.claim)
        linked = next((f for f in findings if f.category in INFORMATION_HARM and index in f.claim_indices), None)
        if _substantive_claim(claim, fact, body) and attributable_assertion(assertion, body, fact, linked is not None):
            if claim.verdict == "mixed":
                reading = DISTORT
            elif ABSOLUTE_AUTHORITY.search(assertion) and OVERSIGHT_DENIED.search(claim.explanation):
                reading = UNCHECKED
            elif EXISTENTIAL_RISK.search(assertion) and FEAR_APPEAL.search(claim.explanation):
                reading = SCARE
            else:
                reading = CORRECT
            application = f"{_period(claim.explanation)} {reading.application}"
            if not text.strip() and body.image_urls:
                application = "The reviewed assertion comes from the shared image. " + application
            add(reading, "clashes", assertion, "reviewed_claim", application, urls[0], claim.explanation)

    # Text cues and behavior readings precede additional individual claims.
    observations = list(signals.values())[:12]
    violence = {THREAT.behavior, PUNISH.behavior, ESCALATE.behavior}
    lead = next((s for s in signals.values() if s.behavior in violence), None) or reviewed_lead
    if not lead:
        lead = next((s for s in signals.values() if s.direction == "clashes" and s.behavior != CORRECT.behavior), None)
        lead = lead or next((s for s in signals.values() if s.direction == "clashes"), None) or next(iter(observations), None)
    if lead:
        lead.primary = True
        if lead not in observations:
            observations[-1] = lead
    directions = {signal.direction for signal in signals.values()}
    if len(directions) == 2 and len({s.direction for s in observations}) == 1:
        slot = -2 if observations[-1].primary else -1
        observations[slot] = next(s for s in signals.values() if s.direction != observations[0].direction)
    if "clashes" in directions:
        verdict = "mixed" if "supports" in directions and not serious else "in_tension"
    else:
        verdict = "aligns" if "supports" in directions else "unclear"
    missing = "clashes" not in directions and any(
        f.status == "identified" and (f.category in VIOLENCE or severe and f.category in TARGETED)
        for f in fact.content_harm.findings
    )
    note = "The saved finding lacks a passage that can be confidently attributed or matched to a specific teaching." if missing else None
    if verdict == "aligns":
        unresolved = any(c.verdict in {"mixed", "disputed", "unverifiable"} for _, c in fact.material_claims())
        if missing or (serious and (unresolved or findings)):
            verdict = "unclear"
            note = note or "The comparison applies to this passage. The review identifies other risks in the same message."
    return ChristianAlignment(verdict=verdict, signals=observations, rubric_version=RUBRIC_VERSION, evidence_note=note)
