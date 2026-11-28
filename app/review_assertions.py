"""Clean extracted assertions for display while preserving stored findings and quotation text."""

import re

from .review_models import FactReview

_PREFIX = re.compile(r"^(?:(?:/[a-z][\w-]*\b\s*[:–—-]?|</?[a-z][\w-]*>|(?:reviewed assertion|claim|assertion)\s*:)\s*)+", re.I)
_TAG = re.compile(r"</?(?:claim|assertion|image|visual|ocr|caption)(?:\s+[^<>]*)?>", re.I)
_NOTE = re.compile(
    r"\s*[\[(](?:implied\b|inferred\b|visible\b|visual\b|text\b|ocr\b|image\b|"
    r"meme\b|caption\b|labeled\b|labelled\b|overlaid\b|title\b|shown\b|"
    r"as (?:shown|depicted|stated|quoted|labeled|captioned)\b)(?:[^()[\]]|\([^()]*\))*[\])]", re.I
)


def clean_assertion(text: str) -> str:
    sentence = _PREFIX.sub("", _TAG.sub("", " ".join(text.split()))).strip(" <>")
    sentence = _NOTE.sub("", sentence).strip(" <>").rstrip(" ;:")
    if 0 < len(sentence) < 300 and sentence[-1] not in '.!?”’"':
        sentence += "."
    return sentence


def display_fact_review(fact: FactReview) -> FactReview:
    claims = []
    for claim in fact.claims:
        assertion = clean_assertion(claim.claim) or "The extracted assertion is unavailable."
        claims.append(claim if assertion == claim.claim else claim.model_copy(update={"claim": assertion}))
    return fact.model_copy(update={"claims": claims})
