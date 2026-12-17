"""Shared cues for public stakes and incidental assertion errors."""
from functools import lru_cache
import json
from pathlib import Path
import re

from .cache import cache_key
from .review_models import FactReview, ReviewRequest

INCIDENTAL = re.compile(
    r"\b(?:typo|misspell\w*|misstated the (?:name|title)|mislabeled|mislabelled|axis labels?|chart labels?|"
    r"label(?:l)?ed (?:as )?['“\"]|(?:image|graphic|chart) (?:reads|shows the (?:label|caption)))", re.I
)

PUBLIC_STAKES = (
    (re.compile(r"\b(?:nasdaq(?:-100)?|s&p\s*500|dow jones|stock markets?|market (?:value|decline|crash|loss)|"
                r"inflation|unemployment|economic growth|interest rates|gdp|tax rates?|employment|job growth|construction jobs?|population.{0,40}has a job)\b", re.I),
     "Give readers the measure, the comparison period, and any limits on what it shows."),
    (re.compile(r"\b(?:ipcc|climate (?:science|change|risk|assessment|projections?|predictions?)|carbon emissions|"
                r"vaccin\w*|public health|epidemic|pandemic)\b", re.I),
     "Explain what the assessment actually found and what a change to its assumptions means."),
    (re.compile(r"\b(?:vot\w*|ballots?|elections?|polling places?|polling hours?|certif\w*|"
                r"courts?|judges?|ruling|lawful authority|absolute right|statutory|constitution\w*|criminal charges?|"
                r"pardon\w*|felon\w*|briber\w*|fraud\w*|murder\w*|indict\w*)\b", re.I),
     "Give readers the specific record that establishes what happened and who was responsible."),
    (re.compile(r"\b(?:public safety|deaths?|fatalit\w*|explosi\w*|detonat\w*|military|war|"
                r"airstrikes?|missiles?|drones?|nuclear|deport\w*|border crossings?|immigration|immigrants?|"
                r"government (?:spending|shutdown|program)|human rights|space missions?|public benefits|medicaid|medicare|social security|food stamps)\b", re.I),
     "State what the source establishes and qualify details the record leaves open."),
)

IMPLIED_CAPTION = re.compile(r"\b(?:implied|inferred) by (?:the |a )?(?:quote\w*|image|caption|meme)", re.I)
ATTRIBUTED_EXPECTATION = re.compile(r"\b(?:expects?|hopes?|intends?|wanted|wants?|believes?) (?:to|that)\b", re.I)


def is_incidental(assertion: str, *, has_images: bool = False) -> bool:
    return bool(INCIDENTAL.search(assertion) or (
        has_images and IMPLIED_CAPTION.search(assertion) and ATTRIBUTED_EXPECTATION.search(assertion)
    ))


# Older reviews often split a single anecdote into several checkable details.
# Match only standalone background statements, leaving a larger argument intact.
_PERSONAL = r"(?:(?:president )?(?:donald (?:j\.? )?)?trump|the president|i|he|she|we)"
_ATTRIBUTION = re.compile(
    rf"^(?:{_PERSONAL}|the (?:post|author)) "
    r"(?:says?|said|states?|stated|reports?|reported|claims?|claimed|announced)[:,]?(?: that)? "
)
_OBSERVATION = re.compile(
    r"(?:the )?(?:sky (?:is|was) (?:blue|clear)|grass (?:is|was) green|sun rises in the east|"
    r"sun sets in the west|water is wet|sun (?:is|was) shining|weather (?:is|was) (?:sunny|nice|clear))"
)
_FAMILY = (r"(?:(?:the|his|her|their|our|my) |(?:[\w-]+ ){0,3}[\w'-]+'s )?"
           r"(?:family(?: members)?|relatives|parents|loved ones)"
           r"(?: of (?:the|a) (?:murder |shooting )?victim)?")
_SERVICE = r"(?:(?:the|a|his|her|their|[\w'-]+'s) )?(?:funeral(?: service)?|memorial service|burial)"
_DESTINATION = r"(?:the )?(?:united states(?: of america)?|u\.?s\.?a?|america)"
_FAMILY_LOGISTICS = re.compile(
    rf"(?:{_PERSONAL}(?:'s|'m|'re)? (?:(?:is|was|will|would|helped|has helped|plans to|arranged to) )?"
    rf"(?:bring|bringing|brought|fly|flying|flew|invite|invited) {_FAMILY} (?:to|into) {_DESTINATION}"
    rf"|{_FAMILY} (?:(?:has|have|had|will|would|is|are) )?(?:just )?"
    rf"(?:arrived?|arriving|travell?(?:ed|ing)?|came|coming|flew) (?:to|in) {_DESTINATION})"
    rf"(?: (?:for|to attend) {_SERVICE})?"
    rf"|{_FAMILY} (?:(?:plans? to|will|would|is|are) )?(?:attend|attended|attending) {_SERVICE}"
    rf"|{_PERSONAL} (?:offered|sent|expressed|extended) (?:his |her |our )?condolences to {_FAMILY}"
)
_WHEN = re.compile(r" (?:today|tomorrow|yesterday|(?:on )?(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday))$")


def is_background_detail(assertion: str) -> bool:
    text = " ".join(assertion.casefold().replace("’", "'").replace("u.s.", "us").split())
    text = _ATTRIBUTION.sub("", text.strip(' “”.!?"')).strip(' “”.!?"')
    text = _WHEN.sub("", text)
    return bool(_OBSERVATION.fullmatch(text) or _FAMILY_LOGISTICS.fullmatch(text))


_CAMPAIGN = re.compile(
    r"\b(?:endors\w+|vote for|running for|re-?election|campaign|candidate|runoff)\b", re.I)
_INTRODUCTION = re.compile(
    r"\b(?:running (?:for|against)|ran (?:for|against)|opponents?|opposing candidates|"
    r"(?:is|was|are|were) (?:an? |the )?(?:incumbent|candidate|senator|representative|congress(?:man|woman)|"
    r"state (?:representative|senator)|business(?:man|woman)|(?:small[- ]?)?business owner|"
    r"(?:[\w-]+ )?veteran|[\w-]+[- ]generation)|serv(?:es?|ed) (?:as|in)|"
    r"chairs? (?:the|a)|(?:congressional|senate|house) district)\b", re.I)
_CONSEQUENCE = re.compile(
    r"[$%]|\b(?:vot\w*|ballot\w*|polls?|deadlines?|results?|scheduled|won|lost|defeated|"
    r"passed|introduced|sponsored|signed|blocked|fund\w*|oppos(?:es?|ed)|supports?|"
    r"tax\w*|costs?|millions?|billions?|created|cut|raised|increased|reduced|appointed|"
    r"resigned|removed|charged|accus\w*|criminal|fraud\w*|illegal\w*|fals\w*|lied|arrest\w*|"
    r"sentenced|convicted|murder\w*|killed|attack\w*|banned|propos\w*|because|therefore|"
    r"never|not|denie[sd]|ineligible|disqualif\w*)\b", re.I)


def context_key(body: ReviewRequest, assertions: list[str]) -> str:
    """Bind a blind relevance decision to exactly this post and assertion order."""
    from .review_registry import publication_key
    return cache_key("claim-context", {}, [publication_key(body), assertions])


@lru_cache(maxsize=4)
def _decisions(path: Path, mtime_ns: int) -> dict:
    decisions = json.loads(path.read_text(encoding="utf-8"))
    return decisions if isinstance(decisions, dict) else {}


def _reviewed_context(body: ReviewRequest, assertions: list[str], database: Path):
    if body.item_type != "post" or not body.item_id:
        return None
    path = Path(database).with_suffix(".claim-context.json")
    try:
        saved = _decisions(path, path.stat().st_mtime_ns)
    except (OSError, ValueError):
        return None
    indices = saved.get(context_key(body, assertions))
    if isinstance(indices, list) and all(type(i) is int and 0 <= i < len(assertions) for i in indices):
        return set(indices)
    return None


def background_indices(body: ReviewRequest, fact: FactReview, assertions: list[str], database: Path) -> list[int]:
    if not assertions:
        return []
    protected = {i for f in fact.content_harm.findings if f.status == "identified" for i in f.claim_indices}
    protected.update(n.claim_index for n in fact.claim_research if n.rebuttal)
    indices = _reviewed_context(body, assertions, database)
    if indices is None:
        # For new items the planner already applies the full relevance test.
        # Only infer a résumé detail when the surrounding item is a campaign pitch.
        campaign = _CAMPAIGN.search(body.text)
        indices = {i for i, text in enumerate(assertions) if is_background_detail(text) or (
            campaign and _INTRODUCTION.search(text) and not _CONSEQUENCE.search(text)
        )}
    # The post tally counts each proposition once. Reply reviews retain their
    # individual findings and receive a single weight in harm_composition.
    if body.item_type != "post":
        return sorted(indices - protected)
    seen = set()
    for i, text in enumerate(assertions):
        if i in indices:
            continue
        identity = (" ".join(text.casefold().split()).rstrip(".!?"), fact.claims[i].verdict)
        if identity in seen:
            indices.add(i)
        seen.add(identity)
    return sorted(indices - protected)
