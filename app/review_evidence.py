"""Keep saved harm evidence anchored to the text or images that were reviewed."""
from .errors import ServiceError
from .text import anchored_evidence_ranges, clean_text


VIOLENCE = {"direct_violence", "incitement", "credible_threat_language"}
TARGETED = {"hate_slur", "coded_hate", "dog_whistle", "dehumanization", "scapegoating",
            "exclusionary_rhetoric", "harassment", "extreme_hostility", "harassment_campaign", "conspiratorial_targeting"}


def clean_review_input(body):
    return body.model_copy(update={
        "text": clean_text(body.text), "context": clean_text(body.context),
        "related_comments": [item.model_copy(update={"text": clean_text(item.text)}) for item in body.related_comments],
    })


def anchor_findings(body, review, *, strict=False):
    """Use verbatim original wording when a unique typographic match exists."""
    text = clean_text(body.text)
    harm = review.content_harm
    findings = []
    for finding in harm.findings:
        excerpt = clean_text(finding.excerpt)
        if finding.evidence_from == "text":
            spans = anchored_evidence_ranges(text, excerpt)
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
    identified = [f for f in review.content_harm.findings if f.status == "identified"
                  and (f.category in VIOLENCE | TARGETED or review.content_harm.score >= 45)]
    return bool(identified) and not any(
        anchored_evidence_ranges(text, f.excerpt) if f.evidence_from == "text"
        else body.image_urls and review.content_harm.images_assessed and clean_text(f.excerpt).strip() for f in identified
    )
