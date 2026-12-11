"""Archive statistics and repeated assertions derived from saved Trump reviews."""
from __future__ import annotations

from collections import Counter
from collections.abc import Iterable
from datetime import date, datetime, timedelta, timezone
from difflib import SequenceMatcher
import json
from pathlib import Path
import re
from statistics import median
import unicodedata
from typing import Literal

from pydantic import BaseModel, Field, ValidationError

from .cache import SCHEMA_VERSION
from .errors import ServiceError
from .models import HARM_ORDINAL, HarmLevelName, PostItem
from .review import compose_saved_review
from .review_assertions import post_claim_indices, post_has_claim
from .review_models import FactReview, ItemReview, ReviewRequest
from .review_registry import ReviewRegistry, input_key, is_trump_account, legacy_public_item, matches_item, publication_key


class SavedPost(BaseModel):
    item: PostItem
    review: ItemReview


FeedFilter = Literal["claims", "high_harm"]


class SavedFeed(BaseModel):
    items: list[SavedPost]
    next_cursor: str | None = None


Relation = Literal["repeated_claim", "opposing_verdicts", "opposing_assertions", "related_claim"]


class Callback(BaseModel):
    post_id: str
    posted_at: datetime
    relation: Relation


class Pattern(BaseModel):
    label: str
    count: int


class Week(BaseModel):
    starts_on: date
    observed: int = 0
    reviewed: int = 0
    scored: int = 0
    average_harm: float | None = None
    themes: list[Pattern] = Field(default_factory=list)
    uppercase_words: list[Pattern] = Field(default_factory=list)


class WordUsage(BaseModel):
    text_posts: int
    terms: list[Pattern]


ClaimOutcome = Literal["supported", "mixed", "disputed", "unverifiable"]


class ArchiveStats(BaseModel):
    observed_posts: int = 0
    reviewed_posts: int = 0
    scored_posts: int = 0
    median_harm: float | None = None
    harm_levels: dict[HarmLevelName, int] = Field(default_factory=lambda: dict.fromkeys(HARM_ORDINAL, 0))
    posts_with_claims: int = 0
    posts_with_disputed_claims: int = 0
    claim_verdicts: dict[ClaimOutcome, int] = Field(
        default_factory=lambda: dict.fromkeys(("supported", "mixed", "disputed", "unverifiable"), 0))
    oldest_post: datetime | None = None
    newest_post: datetime | None = None


class Editorial(BaseModel):
    weeks: list[Week]
    callbacks: dict[str, Callback]
    word_usage: WordUsage | None = None
    archive_stats: ArchiveStats = Field(default_factory=ArchiveStats)


# The labels group visible subject matter. They do not infer intent or coordination.
THEMES = {
    "Elections": r"\b(?:elections?|voter[s]?|ballots?|voting)\b",
    "Immigration": r"\b(?:immigration|immigrants?|deport\w*|bord(er|ers)|asylum)\b",
    "Economy": r"\b(?:economy|economic|tariffs?|inflation|jobs?|unemployment|prices?|nasdaq|gdp)\b",
    "Courts and crime": r"\b(?:courts?|judges?|crime|criminal|convictions?|lawsuits?)\b",
    "Foreign affairs": r"\b(?:foreign policy|nato|ceasefire|sanctions?|trade deal|military|war)\b",
    "Health": r"\b(?:health(?:care)?|vaccines?|medicare|medicaid|hospitals?|disease)\b",
}
THEMES = {label: re.compile(pattern, re.IGNORECASE) for label, pattern in THEMES.items()}
CAPS = re.compile(r"\b[A-Z]{3,}\b")
LINK = re.compile(r"https?://\S+", re.IGNORECASE)
CLAIM_TOKENS = re.compile(r"[+-]?\d+(?:[.,]\d+)*%?|[^\W\d_]+(?:['’][^\W\d_]+)*", re.UNICODE)
SCOPE_WORDS = frozenset("no not never neither without before after over under fewer more less least most higher lower increased decreased".split())
AUXILIARIES = frozenset("is are was were has have had will can could should must".split())
NEGATION_QUALIFIERS = frozenset("only just merely necessarily always".split())
COMMON = frozenset("the a an is are was were with in on of for from and or to by has had have that this it its as be".split())
WORD_URL = re.compile(r"https?://\S+|www\.\S+", re.IGNORECASE)
WORD_MENTION = re.compile(r"(?<!\w)@[\w.-]+")
_WORD_POLICY = json.loads(Path(__file__).with_name("editorial_word_policy.json").read_text())
AUTHOR_SIGNATURE = re.compile(_WORD_POLICY["signature"], re.IGNORECASE)
EXCLUDED_CAPS = frozenset(_WORD_POLICY["excluded_caps"])
POST_WORDS = re.compile(r"(?<!\w)[^\W\d_]+(?:'[^\W\d_]+)*(?!\w)")
ENDORSEMENT_MODIFIERS = re.compile(r"\b(?:complete\s+and\s+total|total\s+and\s+complete)\s+(?=endorsement\b)", re.I)
WORD_FILLER = COMMON | frozenset("""
    about above across actually again all almost also always am among any anyone around back been before being
    below best better both bring but can come coming could create day days did do does done down during each
    early end enough even ever every everything everyone far few find first follow further get getting give go
    goes going good got great greatest here high him his how however i if important into just keep kind know
    last later latest least less let let's like little look lot made make making many may me might mine months
    more most much must my near need needed never new next nice no not now off often old once one only other
    our ours out over own part people place please put quite really right said same say says see set she should
    since so some something still such sure take tell thank thanks them then there these they thing things think
    those through time times today together tomorrow too top true try two under until up upon us use very want
    way we well went were what when where which while who why will wish within without wonderful work working
    world would year years yesterday yet you your yours america american americans country nation
    president presidential secretary governor senator congressman congresswoman mayor minister federal national
    agency artificial building center club company course department group headquarters meeting program street team
    united states house office state dear mr ms mrs dr monday tuesday wednesday thursday friday saturday sunday
    january february march april june july august september october november december
""".split())
POLITICAL_TERMS = re.compile(
    r"illegals?|democrats?|dumocrats?|demoncrats?|radicals?|republicans?|leftists?|"
    r"liberals?|conservatives?|socialis[mt]s?|communis[mt]s?|maga|rinos?|gop|biden|obama|"
    r"clinton|harris|pelosi|schumer|congress|senate|congressional|impeach\w*|"
    r"migrants?|asylum|refugees?|citizenship|amnesty|sanctuary|invasions?|cartels?|"
    r"welfare|benefits|obamacare|affordability|tax(?:es|ation)?|trade|deficit|"
    r"recession|salaries|wages|manufacturing|fentanyl|opioids?|overdoses?|"
    r"fraud|corruption|hoax(?:es)?|rigged|weaponiz\w*|pardon\w*|"
    r"transgender|dei|woke|antifa|terroris(?:m|ts?)|hostages?|hamas|"
    r"ukraine|russia|china|israel|iran|gaza|venezuela|ice|doj|fbi|nato"
)


def _records(store: ReviewRegistry, item_id: str | None = None, *,
             max_id: str | None = None, feed_filter: FeedFilter | None = None):
    # Read only post rows and perform alias lookup on the same snapshot as the inputs.
    where = "o.item_id=?" if item_id is not None else "json_extract(o.input_json,'$.item_type')='post'"
    parameters = [item_id] if item_id is not None else []
    if max_id is not None:
        where += " AND (length(o.item_id),o.item_id)<(length(?),?)"
        parameters.extend((max_id, max_id))
    order = "ORDER BY length(o.item_id) DESC,o.item_id DESC" if feed_filter else ""
    with store._connection() as db:
        db.execute("BEGIN")
        rows = db.execute(f"""SELECT o.item_id,o.input_json,
            b.input_key AS bound_input,b.result_key,
            d.input_key AS display_input,d.payload AS display_json,
            r.payload,r.schema_version
            FROM observed_items o LEFT JOIN item_reviews b USING(item_id)
            LEFT JOIN item_display d USING(item_id)
            LEFT JOIN results r ON r.key=b.result_key AND r.kind='sourced-review'
            WHERE {where} {order}""", parameters)
        for row in rows:
            try:
                body = ReviewRequest.model_validate_json(row["input_json"])
                if body.item_type != "post" or body.item_id != row["item_id"]:
                    continue
                item = legacy_public_item(body)
                digest = input_key(body)
                if row["display_input"] == digest and row["display_json"]:
                    item = PostItem.model_validate_json(row["display_json"])
                if not is_trump_account(item):
                    continue
            except (ValidationError, ValueError, TypeError):
                continue

            if row["result_key"]:
                cached = row if row["bound_input"] == digest else None
            else:
                scoped = publication_key(body, digest)
                cached = db.execute("""SELECT payload,schema_version FROM results WHERE kind='sourced-review'
                    AND key IN (coalesce((SELECT result_key FROM review_aliases WHERE input_key=?),?),
                                coalesce((SELECT result_key FROM review_aliases WHERE input_key=?),?))
                    ORDER BY key=coalesce((SELECT result_key FROM review_aliases WHERE input_key=?),?) DESC LIMIT 1""",
                    (scoped, scoped, digest, digest, scoped, scoped)).fetchone()
            try:
                fact = FactReview.model_validate_json(cached["payload"], strict=True) if (
                    cached and cached["schema_version"] == SCHEMA_VERSION
                ) else None
                if fact and not matches_item(body, fact):
                    fact = None
                if feed_filter == "claims" and (not fact or not post_has_claim(body, fact)):
                    continue
                review = compose_saved_review(body, fact, persist_grade=False) if fact else None
            except (ValidationError, ValueError, TypeError):
                review = None
            yield item, review, body


def saved_archive_post(item_id: str, store: ReviewRegistry | None = None) -> SavedPost:
    for item, review, _ in _records(store or ReviewRegistry(), item_id):
        if review and review.publishable:
            return SavedPost(item=item.model_copy(update={"raw": None, "content_html": ""}), review=review)
    raise ServiceError("post_not_found")


def saved_editorial_feed(feed_filter: FeedFilter, limit: int, max_id: str | None = None,
                         store: ReviewRegistry | None = None) -> SavedFeed:
    items = []
    for item, review, _ in _records(store or ReviewRegistry(), max_id=max_id, feed_filter=feed_filter):
        if not review or not review.publishable:
            continue
        if feed_filter == "high_harm" and (not review.has_scored_evidence or review.harm.level not in {"high", "critical"}):
            continue
        if len(items) == limit:
            return SavedFeed(items=items, next_cursor=items[-1].item.id)
        items.append(SavedPost(item=item.model_copy(update={"raw": None, "content_html": ""}), review=review))
    return SavedFeed(items=items)


def _post_date(item: PostItem) -> datetime | None:
    try:
        value = datetime.fromisoformat(item.created_at or "")
        return value.astimezone(timezone.utc) if value.tzinfo else value.replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def _word_text(text: str) -> str:
    text = unicodedata.normalize("NFKC", text).replace("’", "'")
    text = WORD_MENTION.sub(lambda m: "realDonaldTrump" if m[0].rstrip(".").casefold() == "@realdonaldtrump" else " ",
                            WORD_URL.sub(" ", text))
    return AUTHOR_SIGNATURE.sub(" ", text)


def _words(text: str) -> Counter:
    return Counter(word for word in CAPS.findall(_word_text(text)) if word not in EXCLUDED_CAPS)


def _themes(item: PostItem, fact: FactReview) -> Counter:
    claims = [claim.claim for claim in fact.claims if claim.verdict not in {"opinion", "satire"}]
    text = LINK.sub(" ", " ".join([item.content_text, *claims]))
    return Counter(label for label, pattern in THEMES.items() if pattern.search(text))


def _patterns(counts: Counter, limit: int = 8) -> list[Pattern]:
    return [Pattern(label=label, count=count) for label, count in
            sorted(counts.items(), key=lambda entry: (-entry[1], entry[0])) if count > 1][:limit]


def _word_usage(texts: Iterable[str]) -> WordUsage:
    counts, name_posts = Counter(), Counter()
    text_posts = 0
    for text in texts:
        text = ENDORSEMENT_MODIFIERS.sub("", _word_text(text))
        words = list(POST_WORDS.finditer(text))
        text_posts += bool(words)
        names, previous_end = set(), 0
        for match in words:
            raw = match.group()
            word = raw.casefold().removesuffix("'s")
            gap = text[previous_end:match.start()]
            within_sentence = previous_end and not any(mark in gap for mark in ".!?\n")
            previous_end = match.end()
            if word in WORD_FILLER or len(word) < 3 or "'" in word:
                continue
            counts[word] += 1
            if within_sentence and raw[0].isupper() and raw[1:].islower():
                names.add(word)
        name_posts.update(names)
    important = Counter({word: count for word, count in counts.items() if count > 1 and (
        POLITICAL_TERMS.fullmatch(word) or name_posts[word] >= 2
        or any(theme.fullmatch(word) for theme in THEMES.values())
    )})
    return WordUsage(text_posts=text_posts, terms=_patterns(important, limit=12))


def _assertions(fact: FactReview) -> dict[tuple[str, ...], str | None]:
    assertions = {}
    for claim in fact.claims:
        if claim.verdict in {"opinion", "satire"}:
            continue
        tokens = tuple(CLAIM_TOKENS.findall(unicodedata.normalize("NFKC", claim.claim).casefold().replace("’", "'")))
        if len(set(tokens) - COMMON) < 4 or len(tokens) < 6:
            continue
        verdict = claim.verdict if fact.sources_checked and claim.source_urls else None
        if tokens in assertions and assertions[tokens] != verdict:
            verdict = None
        assertions[tokens] = verdict
    return assertions



def _polarity(tokens: tuple[str, ...]) -> tuple[tuple[str, ...], bool]:
    # Restrict inversion to a single, explicit negation after the same auxiliary.
    if tokens.count("not") == 1:
        index = tokens.index("not")
        if (0 < index < len(tokens) - 1 and tokens[index - 1] in AUXILIARIES
                and tokens[index + 1] not in NEGATION_QUALIFIERS):
            return tokens[:index] + tokens[index + 1:], True
    return tokens, False


def _similar_key(tokens: tuple[str, ...]):
    content = tuple(token for token in tokens if token not in COMMON)
    if len(set(content)) < 6:
        return None
    # Shared subjects and numeric/scope anchors limit misleading comparisons.
    protected = tuple(token for token in tokens if any(c.isdigit() for c in token) or token in SCOPE_WORDS)
    return content[:3], protected


def _similar_claim(newer: tuple[str, ...], earlier: tuple[str, ...]) -> bool:
    match = SequenceMatcher(None, newer, earlier, autojunk=False)
    if match.ratio() < .86:
        return False
    shared = match.find_longest_match()
    return shared.size >= 5 and len(set(newer[shared.a:shared.a + shared.size]) - COMMON) >= 3


def saved_editorial(store: ReviewRegistry | None = None) -> Editorial:
    dated = []
    archive = ArchiveStats()
    archive_scores = []
    for item, review, body in _records(store or ReviewRegistry()):
        posted = _post_date(item)
        if not posted:
            continue
        dated.append((posted, item, review))
        if not review or not review.publishable:
            continue
        archive.reviewed_posts += 1
        if review.has_scored_evidence:
            archive_scores.append(review.harm.score)
            archive.harm_levels[review.harm.level] += 1
        if review.has_post_claim:
            fact = review.fact_check
            outcomes = [fact.claims[i].verdict for i in post_claim_indices(body, fact)
                        if fact.claims[i].verdict == "unverifiable" or
                        (fact.sources_checked and fact.verification_method == "web_sources" and fact.claims[i].source_urls)]
            archive.posts_with_claims += bool(outcomes)
            archive.posts_with_disputed_claims += "disputed" in outcomes
            for outcome in outcomes:
                archive.claim_verdicts[outcome] += 1
    if not dated:
        return Editorial(weeks=[], callbacks={})

    archive.observed_posts = len(dated)
    archive.scored_posts = len(archive_scores)
    archive.median_harm = median(archive_scores) if archive_scores else None
    archive.oldest_post = min(entry[0] for entry in dated)
    archive.newest_post = max(entry[0] for entry in dated)
    latest = archive.newest_post.date()
    monday = latest - timedelta(days=latest.weekday())
    weeks = {monday - timedelta(weeks=i): [] for i in range(8)}
    seen: dict[tuple[str, ...], dict[tuple[bool, str | None], tuple[datetime, str]]] = {}
    similar = {}
    callbacks = {}
    for posted, item, review in sorted(dated, key=lambda entry: (entry[0], int(entry[1].id))):
        week = posted.date() - timedelta(days=posted.weekday())
        if week in weeks:
            weeks[week].append((item, review))
        if not review or not review.publishable:
            continue
        candidates: list[tuple[int, datetime, str, Relation]] = []
        comparisons = []
        for tokens, verdict in _assertions(review.fact_check).items():
            base, negative = _polarity(tokens)
            history = seen.setdefault(base, {})
            for (was_negative, earlier_verdict), (earlier, earlier_id) in history.items():
                if earlier < posted:
                    if negative != was_negative:
                        candidates.append((3, earlier, earlier_id, "opposing_assertions"))
                    elif {verdict, earlier_verdict} == {"supported", "disputed"}:
                        candidates.append((2, earlier, earlier_id, "opposing_verdicts"))
                    else:
                        candidates.append((1, earlier, earlier_id, "repeated_claim"))
            history[negative, verdict] = posted, item.id
            key = _similar_key(tokens)
            if key:
                comparisons.append((key, tokens))
        find_similar = not candidates
        for key, tokens in comparisons:
            bucket = similar.setdefault(key, {})
            if find_similar:
                for previous, (earlier, earlier_id) in reversed(bucket.items()):
                    if earlier < posted and _similar_claim(tokens, previous):
                        candidates.append((0, earlier, earlier_id, "related_claim"))
                        break
            bucket.pop(tokens, None)
            bucket[tokens] = posted, item.id
            if len(bucket) > 24:
                del bucket[next(iter(bucket))]
        if candidates:
            _, earlier, earlier_id, relation = max(candidates)
            callbacks[item.id] = Callback(post_id=earlier_id, posted_at=earlier, relation=relation)

    result = []
    for week, items in weeks.items():
        scores = []
        reviewed = 0
        themes, words = Counter(), Counter()
        for item, review in items:
            if review and review.publishable:
                reviewed += 1
                if review.has_scored_evidence:
                    scores.append(review.harm.score)
                themes.update(_themes(item, review.fact_check))
                words.update(_words(item.content_text))
        result.append(Week(starts_on=week, observed=len(items), reviewed=reviewed, scored=len(scores),
                           average_harm=round(sum(scores) / len(scores), 1) if scores else None,
                           themes=_patterns(themes), uppercase_words=_patterns(words)))
    usage = _word_usage(item.content_text for items in weeks.values() for item, _ in items)
    return Editorial(weeks=result, callbacks=callbacks, word_usage=usage, archive_stats=archive)
