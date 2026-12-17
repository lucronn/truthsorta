from __future__ import annotations

import os
import re
from dataclasses import dataclass

from .models import HarmLevel, HarmLevelName, HarmScore

# Heuristic fallback when AGENT_SCORING=0 or the LLM agent is unavailable.


@dataclass(frozen=True)
class SignalGroup:
    category: str
    weight: int
    patterns: tuple[re.Pattern[str], ...]


def _p(*exprs: str) -> tuple[re.Pattern[str], ...]:
    return tuple(re.compile(e, re.I) for e in exprs)


SIGNAL_GROUPS: tuple[SignalGroup, ...] = (
    SignalGroup(
        "direct_violence",
        45,
        _p(
            r"\b(kill|murder|assassinate|shoot|stab|bomb|behead)\b.{0,40}\b(him|her|them|trump|you)\b",
            r"\b(death\s+threat|i('ll| will)\s+(kill|shoot|murder))\b",
            r"\b(hang|lynch|execute)\s+(him|her|them|trump)\b",
        ),
    ),
    SignalGroup(
        "incitement",
        35,
        _p(
            r"\b(someone\s+should\s+(kill|shoot|bomb)|make\s+him\s+disappear)\b",
            r"\b(do\s+it\s+already|take\s+him\s+out)\b",
            r"\b(civil\s+war\s+now|start\s+shooting)\b",
        ),
    ),
    SignalGroup(
        "hate_slur",
        30,
        _p(
            r"\b(nigg|kike|spic|chink|faggot|tranny|retard)\w*\b",
            r"\b(gas\s+the|heil\s+hitler|white\s+power)\b",
        ),
    ),
    SignalGroup(
        "doxxing",
        28,
        _p(
            r"\b(home\s+address|doxx?|swat\s+him|here'?s\s+where\s+he\s+lives)\b",
            r"\b\d{1,5}\s+\w+\s+(st|street|ave|avenue|rd|road|blvd)\b",
            r"\b(\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4})\b",
        ),
    ),
    SignalGroup(
        "self_harm",
        25,
        _p(
            r"\b(kill\s+yourself|kys|commit\s+suicide|end\s+your\s+life)\b",
            r"\b(go\s+die|hope\s+you\s+die)\b",
        ),
    ),
    SignalGroup(
        "credible_threat_language",
        20,
        _p(
            r"\b(i\s+know\s+where\s+you\s+live|watching\s+you|you('re|\s+are)\s+next)\b",
            r"\b(bullet|gun|ar-?15|glock).{0,30}\b(ready|loaded|coming)\b",
        ),
    ),
    SignalGroup(
        "harassment",
        12,
        _p(
            r"\b(rape|molest|pedophile|groomer)\b",
            r"\b(stupid\s+bitch|piece\s+of\s+shit|go\s+to\s+hell)\b",
        ),
    ),
    SignalGroup(
        "extreme_hostility",
        8,
        _p(
            r"\b(traitor|enemy\s+of\s+the\s+people|burn\s+in\s+hell)\b",
            r"\b(lock\s+him\s+up|string\s+him\s+up)\b",
        ),
    ),
)


_LEVEL_THRESHOLDS: tuple[tuple[int, HarmLevel, HarmLevelName], ...] = (
    (70, HarmLevel.CRITICAL, "critical"),
    (45, HarmLevel.HIGH, "high"),
    (25, HarmLevel.MEDIUM, "medium"),
    (10, HarmLevel.LOW, "low"),
    (0, HarmLevel.NONE, "none"),
)


def standard_points(raw: int) -> int:
    """Full weight through 55, then one point per four and finally per 28."""
    if raw <= 55:
        return raw
    if raw <= 135:
        return 55 + (raw - 55 + 2) // 4
    return min(79, 75 + (raw - 135 + 14) // 28)


def text_only_points(raw: int, categories: list[str]) -> int:
    """Text triage lacks the independent visual evidence required for 100."""
    violence = bool({"direct_violence", "incitement", "credible_threat_language"}.intersection(categories))
    hate = "hate_slur" in categories
    if violence or hate:
        return 80 + min(100, raw) // 10 + 2 * int(violence and hate) + int("incitement" in categories)
    return standard_points(raw)


def rated_score(content: HarmScore, score: int) -> HarmScore:
    for threshold, ordinal, level in _LEVEL_THRESHOLDS:
        if score >= threshold:
            return content.model_copy(update={"score": score, "level": level, "ordinal": int(ordinal)})
    raise ValueError("Harm cannot be negative")


def agent_scoring_enabled() -> bool:
    from .settings import get_settings

    settings = get_settings()
    return settings.scoring and settings.configured


def score_text_heuristic(text: str) -> HarmScore:
    """Return a structured harm triage score via regex heuristics."""
    cleaned = (text or "").strip()
    if not cleaned:
        return HarmScore(
            level="none",
            score=0,
            ordinal=int(HarmLevel.NONE),
            categories=[],
            matched_signals=[],
            rationale="Empty comment text.",
            engine="heuristic",
        )

    score = 0
    categories: list[str] = []
    matched: list[str] = []

    for group in SIGNAL_GROUPS:
        group_hit = False
        for pat in group.patterns:
            m = pat.search(cleaned)
            if m:
                group_hit = True
                matched.append(f"{group.category}:{m.group(0)[:80]}")
        if group_hit:
            categories.append(group.category)
            score += group.weight

    score = text_only_points(score, categories)
    level_name: HarmLevelName = "none"
    ordinal = 0
    for threshold, level, name in _LEVEL_THRESHOLDS:
        if score >= threshold:
            level_name = name
            ordinal = int(level)
            break

    if not categories:
        rationale = "No heuristic harm signals matched."
    else:
        rationale = (
            f"Matched categories {categories}. Text assessment {score} ({level_name})."
        )

    return HarmScore(
        level=level_name,
        score=score,
        ordinal=ordinal,
        categories=categories,
        matched_signals=matched[:20],
        rationale=rationale,
        engine="heuristic",
    )


def score_texts_heuristic(texts: list[str]) -> list[HarmScore]:
    return [score_text_heuristic(t) for t in texts]


def score_texts(texts: list[str], *, use_cache: bool = True) -> list[HarmScore]:
    """Use durable results, with per-item fallback for model failures."""
    from .agent import score_texts_agent

    return score_texts_agent(texts, use_cache=use_cache)


def score_text(text: str, *, use_cache: bool = True) -> HarmScore:
    return score_texts([text], use_cache=use_cache)[0]


def summarize_levels(comments_harm: list[HarmScore]) -> dict[str, int]:
    counts = {name: 0 for _, _, name in _LEVEL_THRESHOLDS}
    for h in comments_harm:
        counts[h.level] = counts.get(h.level, 0) + 1
    return counts
