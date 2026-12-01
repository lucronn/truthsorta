"""Shared cleanup and conservative matching of excerpts against observed text."""
import json
from pathlib import Path
import re

_POLICY = json.loads(Path(__file__).with_name("text_policy.json").read_text())
_INVISIBLE = re.compile(_POLICY["invisible"])
_REPLACEMENTS = re.compile(_POLICY["replacements"])
_QUOTES = {c: "[" + re.escape(chars) + "]" for key in ("apostrophes", "quotation_marks")
           for chars in [_POLICY[key]] for c in chars}


def clean_text(text: str) -> str:
    text = _INVISIBLE.sub("", text)

    def replacement(match):
        before = text[match.start() - 1] if match.start() else ""
        after = text[match.end():match.end() + 1]
        return " " if before.isalnum() and after.isalnum() else ""

    return _REPLACEMENTS.sub(replacement, text)


def evidence_ranges(text: str, excerpt: str) -> list[tuple[int, int]]:
    """Return positions in clean original text. Never relax words or numbers."""
    parts = clean_text(excerpt).split()
    if not parts:
        return []
    literal = r"\s+".join("".join(_QUOTES.get(char, re.escape(char)) for char in part) for part in parts)
    prefix = r"(?<!\w)" if parts[0][0].isalnum() else ""
    suffix = r"(?!\w)" if parts[-1][-1].isalnum() else ""
    return [match.span(1) for match in re.finditer(f"(?=({prefix}{literal}{suffix}))", text, re.IGNORECASE)]


def anchored_evidence_ranges(text: str, excerpt: str) -> list[tuple[int, int]]:
    return disambiguate_evidence_ranges(text, excerpt, evidence_ranges(text, excerpt))


def disambiguate_evidence_ranges(text: str, excerpt: str, matches: list[tuple[int, int]]) -> list[tuple[int, int]]:
    """Preserve the original casing preference and the wholly duplicated item exception among eligible matches."""
    if len(matches) == 1:
        return matches
    wording = clean_text(excerpt).strip()
    exact = [span for span in matches if text[slice(*span)] == wording]
    if len(exact) == 1:
        return exact
    candidates = exact or matches
    # Both copies of a fully duplicated item have identical context and stance.
    middle = len(text) // 2
    if (len(candidates) == 2 and candidates[0][1] <= middle
            and candidates[1] == tuple(offset + middle for offset in candidates[0])
            and text[:middle] == text[middle:]):
        return candidates
    return []


def unique_evidence_range(text: str, excerpt: str) -> tuple[int, int] | None:
    spans = anchored_evidence_ranges(text, excerpt)
    return spans[0] if len(spans) == 1 else None
