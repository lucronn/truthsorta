"""Keep saved harm evidence anchored to the text or images that were reviewed."""
import re

from .errors import ServiceError
from .review_assertions import post_has_claim
from .review_models import FactReview, HarmFinding, ReviewRequest, RhetoricalPosture
from .text import anchored_evidence_ranges, clean_text, disambiguate_evidence_ranges, evidence_ranges


VIOLENCE = {"direct_violence", "incitement", "credible_threat_language"}
TARGETED = {"hate_slur", "coded_hate", "dog_whistle", "dehumanization", "scapegoating",
            "exclusionary_rhetoric", "harassment", "extreme_hostility", "harassment_campaign", "conspiratorial_targeting"}


QUOTED_TEXT = re.compile(
    r'“[^”]*(?:”|$)|"[^"]*(?:"|$)|(?<!\w)‘(?:[^’\n]|’(?=\w))+’(?!\w)|'
    r"(?<!\w)'(?:[^'\n]|'(?=\w))+'(?!\w)"
)
REPORTING_PREFIX = re.compile(
    r"(?!(?:i|we)\b)(?:[\w@.-]+[ \t]+){1,8}(?:said|says|(?<!no )(?<!a )say|wrote|posted|quoted|reported|claimed|alleged)\b[ \t,:]*", re.I,
)
QUOTE_REJECTION = r"(?:i|we)\s+(?:(?:strongly|plainly|explicitly)\s+)?(?:condemn|reject|denounce|oppose|disavow|disagree with)"
REJECTION_PREFIX = re.compile(QUOTE_REJECTION + r"(?:\s+(?:the\s+)?(?:words|quote|statement|language|threat))?\s*[:,]?\s*", re.I)
REJECTED_REPORT = re.compile(QUOTE_REJECTION + r"\s+(?:the|this|that|these|those) (?:claim|accusation|idea|statement|words|threat)\b", re.I)
REJECTION_SUFFIX = re.compile(
    r"[\s.!?,;:—–-]*" + QUOTE_REJECTION + r"\s+(?:(?:it|that|this|these|those)(?:\s+(?:words|language|rhetoric|threat))?"
    r"|the\s+(?:threat|statement|language))[\s.!?]*", re.I,
)
IMAGE_REJECTION = re.compile(
    r"\b(?:i|we) (?:strongly )?(?:condemn|reject|denounce|disavow|disagree with) "
    r"(?:the |this |that )?(?:(?:claim|message|rhetoric|words|threat) (?:in|on) (?:the |this |that )?)?"
    r"(?:image|graphic|screenshot|meme)\b|\b(?:this|the) (?:image|graphic|screenshot|meme) "
    r"(?:is|spreads|promotes) (?:false|misleading|hateful|racist)\b", re.I,
)
REJECTED_CLAIM = re.compile(
    r"(?:this|that|it|(?:this|that|the) (?:claim|statement|message|accusation))"
    r"(?:['’]s| (?:is|was)) (?:simply |plainly |demonstrably )?(?:false|wrong|untrue|not true|unfounded|unacceptable|a lie)\b", re.I,
)
ENDORSEMENT = re.compile(
    r"\b(?:i|we) (?:agree with|endorse|support|stand by) (?:it|that|this|those words|the (?:call|message|claim))\b|"
    r"\b(?:i|we) agree[.!]|\b(?:they|he|she) (?:are|is) (?:absolutely )?right[.!]", re.I,
)
VISUAL_ARGUMENT = re.compile(
    r"\b(?:graphic|chart|poster)\b.{0,40}\b(?:claims?|listing|lists|ranks?|compares?|argues?|alleges?)\b", re.I,
)


def clean_review_input(body):
    return body.model_copy(update={
        "text": clean_text(body.text), "context": clean_text(body.context),
        "related_comments": [item.model_copy(update={"text": clean_text(item.text)}) for item in body.related_comments],
    })


def anchor_findings(body, review, *, strict=False):
    """Use the original wording of the attributable occurrence, or a reported passage saved as evidence."""
    text = clean_text(body.text)
    quotations = _quotations(text)
    harm = review.content_harm
    findings = []
    for finding in harm.findings:
        excerpt = clean_text(finding.excerpt)
        if finding.evidence_from == "text":
            spans = _attributed_spans(text, excerpt, quotations, allow_reported=True)
            if spans:
                excerpt = text[slice(*spans[0])]
                if len(excerpt) > 400:
                    excerpt = finding.excerpt
                    if strict:
                        raise ServiceError("agent_invalid_response")
            elif strict:
                raise ServiceError("agent_invalid_response")
        elif strict and (not body.image_urls or not excerpt.strip()):
            raise ServiceError("agent_invalid_response")
        findings.append(finding.model_copy(update={"excerpt": excerpt or finding.excerpt}))
    if findings == harm.findings:
        return review
    return review.model_copy(update={"content_harm": harm.model_copy(update={"findings": findings})})


def needs_highlight_recheck(body, review) -> bool:
    if body.item_type != "comment":
        return False
    text = clean_text(body.text)
    quotations = _quotations(text)
    identified = [f for f in review.content_harm.findings if f.status == "identified"
                  and (f.category in VIOLENCE | TARGETED or review.content_harm.score >= 45)]
    return bool(identified) and not any(
        _attributed_spans(text, f.excerpt, quotations, allow_reported=True) if f.evidence_from == "text"
        else body.image_urls and review.images_included and review.content_harm.images_assessed and clean_text(f.excerpt).strip() for f in identified
    )


def has_scored_evidence(body, fact, composition) -> bool:
    """Whether the recorded score can be shown as an assessment of this item."""
    text = clean_text(body.text)
    visible_text = re.sub(r"https?://\S+", "", text, flags=re.I).strip()
    assessed_image = bool(body.image_urls and fact.images_included and fact.content_harm.images_assessed)
    authored_text = re.sub(r"^(?:RT|repost)\s*:\s*", "", visible_text, flags=re.I).strip()
    if not authored_text and not assessed_image:
        return False
    sources = {s.url for s in fact.sources} if fact.sources_checked and fact.verification_method == "web_sources" else set()
    if composition.combined_score == 0:
        if composition.status != "complete" or composition.evidence_status == "gaps" or fact.fact_check_status == "insufficient_evidence":
            return False
        if (body.media_present or body.image_urls) and (not assessed_image or fact.images_included < len(body.image_urls)):
            return False
        return not fact.content_harm.findings and all(
            claim.verdict in {"opinion", "satire"} or claim.verdict == "supported" and not sources.isdisjoint(claim.source_urls)
            for _, claim in fact.material_claims()
        )
    findings = list(attributable_findings(body, fact))
    if fact.content_harm.score > 0:
        for finding in findings:
            if finding.category in {"misinformation", "disinformation"} or not finding.explanation.strip():
                continue
            if finding.evidence_from == "image" and not assessed_image:
                continue
            if finding.category in {"coded_hate", "dog_whistle"} or finding.campaign_scope == "documented_campaign":
                if sources.isdisjoint(finding.source_urls):
                    continue
            return True
    if not authored_text and body.item_type == "post" and not post_has_claim(body, fact):
        return False
    for index in composition.claim_indices:
        if not 0 <= index < len(fact.claims):
            continue
        claim = fact.claims[index]
        rated = claim.verdict == "unverifiable" and any(r.claim_index == index for r in composition.claim_risks)
        if not rated and (claim.verdict not in {"mixed", "disputed"} or sources.isdisjoint(claim.source_urls)):
            continue
        linked = [f for f in fact.content_harm.findings if index in f.claim_indices]
        if linked and all(f.evidence_from == "text" and attributable_text(text, f.excerpt) is False for f in linked):
            continue
        grounded_link = any(index in f.claim_indices and f.category in {"misinformation", "disinformation"} for f in findings)
        if attributable_assertion(claim.claim, body, fact, grounded_link):
            return True
    return False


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


def _reported_or_rejected(text, span):
    start, end = span
    wording = QUOTED_TEXT.sub("", text[start:end])
    if ENDORSEMENT.search(wording) and not REJECTED_CLAIM.search(wording):
        return False
    before = re.split(r"""[.!?][”’"']*\s+|\n|\bbut\s+|\bhowever,\s+""", text[:start], flags=re.I)[-1]
    clause = (before + wording).strip()
    if REPORTING_PREFIX.match(clause) or REJECTED_REPORT.match(clause) or REJECTION_PREFIX.fullmatch(before.strip()):
        return True
    after = text[end:].lstrip(" \t\r\n.,:;!?—–-”’\"'")
    return bool(REJECTED_CLAIM.match(after) or REJECTION_SUFFIX.match(after)
                or re.search(r"[.!?]\s+" + REJECTED_CLAIM.pattern, wording, re.I))


def _attributed_spans(text, excerpt, quotations, *, allow_reported=False):
    matches = evidence_ranges(text, excerpt)
    if not matches:
        return None
    own = [span for span in matches if not _reported_or_rejected(text, span)
           and not any(_quotation_only(text, span, q) for q in quotations)]
    if not own and not allow_reported:
        return []
    return disambiguate_evidence_ranges(text, excerpt, own or matches) or None


def _quotations(text):
    quoted = []
    for quote in QUOTED_TEXT.finditer(text):
        closing = {"“": "”", '"': '"'}.get(quote[0][0])
        if closing and len(quote[0]) > 1 and not quote[0].endswith(closing):
            # An unclosed mark after e.g. "We want ALL" can introduce a
            # slogan. Keep it separate from a later first-person sentence.
            # An unclosed quotation attributed to a speaker stays protected.
            before = re.split(r"[.!?]\s+|\n", text[:quote.start()])[-1].strip()
            demand = re.fullmatch(r"(?:i|we) (?:want|demand|support|oppose)(?: (?:all|the|this|these|our))?", before, re.I)
            resume = re.search(r"[.!?]\s+(?=(?:i|we)\b)", quote[0], re.I) if demand else None
            if resume:
                quote = QUOTED_TEXT.match(text, quote.start(), quote.start() + resume.end())
        quoted.append(quote)
    return quoted + list(re.finditer(r"(?m)^[ \t]*>[^\n]*", text))


def unquoted_text(text: str) -> str:
    """Mask quotation characters without joining sentences or changing offsets."""
    visible = list(text)
    for quote in _quotations(text):
        visible[quote.start():quote.end()] = re.sub(r"[^.!?\r\n]", " ", quote[0])
    return "".join(visible)


def attributable_text(text: str, excerpt: str) -> bool | None:
    """True for the author's words, False for reported/disavowed words, None without a reliable anchor."""
    original = clean_text(text)
    spans = _attributed_spans(original, excerpt, _quotations(original))
    return bool(spans) if spans is not None else None


def _assessed_shared_image(body: ReviewRequest, fact: FactReview, text: str) -> bool:
    caption = QUOTED_TEXT.sub(" ", text)
    rejects_image = IMAGE_REJECTION.search(caption) or REJECTED_CLAIM.fullmatch(caption.strip(" .!?\r\n\t"))
    return bool(body.image_urls and fact.images_included and fact.content_harm.images_assessed and not rejects_image)


def attributable_posture(posture: RhetoricalPosture, body: ReviewRequest, fact: FactReview,
                        findings: list[HarmFinding]) -> str | None:
    """Return the original words or an independently retained visible image finding."""
    original = clean_text(body.text)
    if posture.evidence_from == "text":
        spans = _attributed_spans(original, posture.excerpt, _quotations(original))
        return original[slice(*spans[0])] if spans else None
    if not _assessed_shared_image(body, fact, original):
        return None
    for block in fact.screenshot_transcripts:
        if block.uncertain or block.image_index >= fact.images_included:
            continue
        words = clean_text(block.text)
        spans = _attributed_spans(words, posture.excerpt, _quotations(words))
        if spans:
            return words[slice(*spans[0])]
    return next((f.excerpt for f in findings if f.evidence_from == "image"
                 and f.excerpt.casefold() == posture.excerpt.casefold()), None)


def attributable_findings(body: ReviewRequest, fact: FactReview):
    """Identified findings grounded in the item and attributable to its wording or shared image."""
    for _, finding in attributable_finding_rows(body, fact):
        yield finding


def attributable_finding_rows(body: ReviewRequest, fact: FactReview):
    """Keep the original indexes so references between findings survive filtering."""
    original = clean_text(body.text)
    shared_image = _assessed_shared_image(body, fact, original)
    quoted = _quotations(original)
    for index, finding in enumerate(fact.content_harm.findings):
        if finding.status != "identified":
            continue
        if finding.evidence_from == "image":
            if shared_image:
                yield index, finding
            continue
        spans = _attributed_spans(original, finding.excerpt, quoted)
        if spans:
            yield index, finding.model_copy(update={"excerpt": original[slice(*spans[0])]})


def attributable_assertion(assertion: str, body: ReviewRequest, fact: FactReview, linked: bool) -> bool:
    if linked:
        return True
    text = clean_text(body.text)
    if not text.strip():
        return bool(body.image_urls and fact.images_included and fact.content_harm.images_assessed and (
            post_has_claim(body, fact) or VISUAL_ARGUMENT.search(assertion) or VISUAL_ARGUMENT.search(fact.summary)
        ))
    wording = assertion.rstrip(".!? ")
    direct = attributable_text(text, wording)
    if direct is not None or evidence_ranges(text, wording):
        return direct is True
    plain = unquoted_text(text)
    own = " ".join(part for part in re.split(r"(?<=[.!?])\s+|\n", plain) if not (
        REPORTING_PREFIX.match(part.strip()) or REJECTED_REPORT.match(part.strip())
    ))
    # Audited claims may paraphrase a parent post or someone quoted in this
    # item. Look for substantive anchors in the speaker's own wording first.
    stop = {"about", "that", "this", "there", "these", "their", "were", "have", "said", "says", "with", "from",
            "statement", "claim", "post", "they", "what", "would", "could", "should"}
    def words(value):
        return set(re.findall(r"\b[\w’'-]{4,}\b", value.casefold())) - stop
    claim_words = words(assertion)
    shared = claim_words & words(own)
    if len(shared) < min(2, max(1, len(claim_words))):
        return False
    return not any(
        len(claim_words & words(q[0])) > len(shared) for line in text.splitlines()
        for q in QUOTED_TEXT.finditer(line)
    )


def image_finding_speaker(finding: HarmFinding | RhetoricalPosture, fact: FactReview) -> str | None:
    if finding.evidence_from != "image":
        return None
    speakers = {block.speaker for block in fact.screenshot_transcripts if block.image_index < fact.images_included
                and block.speaker and not block.uncertain and anchored_evidence_ranges(block.text, finding.excerpt)}
    return next(iter(speakers)) if len(speakers) == 1 else None
