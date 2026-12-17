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
from textwrap import shorten
import unicodedata
from typing import Literal

from pydantic import BaseModel, Field, ValidationError

from .cache import SCHEMA_VERSION
from .comment_selection import routine_reply
from .errors import ServiceError
from .models import HARM_ORDINAL, HarmLevelName, PostItem
from .review import compose_saved_review
from .review_assertions import post_claim_indices, post_has_claim
from .review_models import FactReview, ItemReview, ReviewRequest
from .review_registry import ARCHIVED_POST, ReviewRegistry, input_key, is_trump_account, legacy_public_item, matches_item, publication_key


class SavedPost(BaseModel):
    item: PostItem
    review: ItemReview


class SavedComment(SavedPost):
    parent: PostItem


FeedFilter = Literal["claims", "reviewed", "high_harm"]


class SavedFeed(BaseModel):
    items: list[SavedPost]
    next_cursor: str | None = None


Relation = Literal["repeated_claim", "opposing_verdicts", "opposing_assertions", "related_claim"]


class Callback(BaseModel):
    post_id: str
    posted_at: datetime
    relation: Relation
    claim_excerpt: str | None = None


class ExamplePost(BaseModel):
    posted_at: datetime
    excerpt: str
    reviewed: bool


class Pattern(BaseModel):
    label: str
    count: int
    post_count: int | None = None
    example_ids: list[str] = Field(default_factory=list)


class WordUsage(BaseModel):
    text_posts: int
    terms: list[Pattern]
    by_posts: list[Pattern] = Field(default_factory=list)
    example_ids: list[str] = Field(default_factory=list)


ClaimOutcome = Literal["supported", "mixed", "disputed", "unverifiable"]


class ClaimExample(BaseModel):
    claim: str
    claim_index: int
    points: int | None


class ArchiveStats(BaseModel):
    observed_posts: int = 0
    reviewed_posts: int = 0
    scored_posts: int = 0
    average_harm: float | None = None
    median_harm: float | None = None
    high_harm_posts: int = 0
    harm_levels: dict[HarmLevelName, int] = Field(default_factory=lambda: dict.fromkeys(HARM_ORDINAL, 0))
    posts_with_claims: int = 0
    posts_with_disputed_claims: int = 0
    posts_with_flagged_claims: int = 0
    posts_with_unsupported_claims: int = 0
    editorial_lie_claims: int = 0
    scored_unsupported_claims: int = 0
    claim_verdicts: dict[ClaimOutcome, int] = Field(
        default_factory=lambda: dict.fromkeys(("supported", "mixed", "disputed", "unverifiable"), 0))
    claim_examples: dict[str, dict[str, ClaimExample]] = Field(default_factory=dict)
    oldest_post: datetime | None = None
    newest_post: datetime | None = None
    samples: dict[str, list[str]] = Field(default_factory=dict)


class Week(BaseModel):
    starts_on: date
    observed: int = 0
    reviewed: int = 0
    scored: int = 0
    average_harm: float | None = None
    themes: list[Pattern] = Field(default_factory=list)
    uppercase_words: list[Pattern] = Field(default_factory=list)
    samples: dict[str, list[str]] = Field(default_factory=dict)
    stats: ArchiveStats = Field(default_factory=ArchiveStats)


class Editorial(BaseModel):
    weeks: list[Week]
    callbacks: dict[str, Callback]
    word_usage: WordUsage | None = None
    archive_stats: ArchiveStats = Field(default_factory=ArchiveStats)
    examples: dict[str, ExamplePost] = Field(default_factory=dict)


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
EXCLUDED_CAPS = frozenset(_WORD_POLICY["excluded_caps"] + _WORD_POLICY["function_words"])
TERM_PLURALS = _WORD_POLICY["term_plurals"]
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
    r"welfare|benefits?|obamacare|affordability|tax(?:es|ation)?|trade|deficit|"
    r"recession|salar(?:y|ies)|wages?|manufacturing|fentanyl|opioids?|overdoses?|"
    r"fraud|corruption|hoax(?:es)?|rigged|weaponiz\w*|pardon\w*|"
    r"transgender|dei|woke|antifa|terroris(?:m|ts?)|hostages?|hamas|"
    r"ukraine|russia|china|israel|iran|gaza|venezuela|ice|doj|fbi|nato"
)


def _search_text(value: str) -> str:
    # Treat curly quotes, hyphens and line breaks as word boundaries for literal text searches.
    text = unicodedata.normalize("NFKC", value).casefold()
    return " ".join(re.findall(r"[^\W_]+", text))


def _records(store: ReviewRegistry, item_id: str | None = None, *,
             max_id: str | None = None, feed_filter: FeedFilter | None = None,
             parent_id: str | None = None, query: str = "", media: bool = False):
    # Resolve the display and review bindings together, including legacy aliases.
    where = "o.item_id=?" if item_id is not None else ARCHIVED_POST.format(column="o.input_json")
    parameters = [item_id] if item_id is not None else []
    if max_id is not None:
        where += " AND (length(o.item_id),o.item_id)<(length(?),?)"
        parameters.extend((max_id, max_id))
    order = "ORDER BY length(o.item_id) DESC,o.item_id DESC" if feed_filter else ""
    with store._connection() as db:
        db.execute("BEGIN")
        if query:
            # Narrow text-only candidates before fetching potentially large saved evidence blobs.
            # Media candidates are checked below against their validated screenshot transcripts.
            db.create_function("archive_search_text", 1, lambda value: _search_text(value or ""), deterministic=True)
            where += """ AND (instr(archive_search_text(json_extract(o.input_json,'$.text')),?) > 0
                OR json_extract(o.input_json,'$.media_present')=1
                OR json_array_length(o.input_json,'$.image_urls')>0
                OR CASE WHEN json_valid(d.payload) THEN json_array_length(d.payload,'$.media_attachments') END>0)"""
            parameters.append(query)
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
                if body.item_id != row["item_id"] or body.item_type != ("comment" if parent_id else "post"):
                    continue
                if parent_id is not None and body.post_id != parent_id:
                    continue
                item = legacy_public_item(body)
                digest = input_key(body)
                if row["display_input"] == digest and row["display_json"]:
                    item = PostItem.model_validate_json(row["display_json"])
                if parent_id is None and not is_trump_account(item):
                    continue
                has_media = bool(item.media_attachments or body.media_present or body.image_urls)
                if media and not has_media:
                    continue
                matches_text = not query or query in _search_text(item.content_text)
                if not matches_text and not has_media:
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
                if not matches_text and not (fact and any(
                    query in _search_text(transcript.text) for transcript in fact.screenshot_transcripts
                )):
                    continue
                if feed_filter == "claims" and (not fact or not post_has_claim(body, fact)):
                    continue
                review = compose_saved_review(body, fact, persist_grade=False, archive_path=store.path) if fact else None
            except (ValidationError, ValueError, TypeError):
                review = None
            yield item, review, body


def _reader_item(item: PostItem) -> PostItem:
    return item.model_copy(update={"raw": None, "content_html": ""})


def saved_archive_post(item_id: str, store: ReviewRegistry | None = None) -> SavedPost:
    for item, review, _ in _records(store or ReviewRegistry(), item_id):
        if review and review.publishable:
            return SavedPost(item=_reader_item(item), review=review)
    raise ServiceError("post_not_found")


def saved_archive_comment(post_id: str, comment_id: str, store: ReviewRegistry | None = None) -> SavedComment:
    store = store or ReviewRegistry()
    parent = next((item for item, _, _ in _records(store, post_id)), None)
    if parent is not None:
        for item, review, body in _records(store, comment_id, parent_id=post_id):
            if (review and review.publishable and review.disposition == "show"
                    and not routine_reply(body.text, has_media=body.media_present or bool(body.image_urls))):
                return SavedComment(item=_reader_item(item), parent=_reader_item(parent), review=review)
    raise ServiceError("comment_not_found")


def saved_editorial_feed(feed_filter: FeedFilter, limit: int, max_id: str | None = None,
                         store: ReviewRegistry | None = None, *, q: str = "", media: bool = False,
                         scored: bool = False) -> SavedFeed:
    items = []
    query = _search_text(q)
    if q.strip() and not query:
        return SavedFeed(items=[])
    for item, review, _ in _records(store or ReviewRegistry(), max_id=max_id, feed_filter=feed_filter,
                                    query=query, media=media):
        if not review or not review.publishable:
            continue
        if feed_filter == "claims" and not review.has_post_claim:
            continue
        if (scored or feed_filter == "high_harm") and not review.has_scored_evidence:
            continue
        if scored and review.harm.score == 0 and len(item.media_attachments) > review.fact_check.images_included:
            continue
        if feed_filter == "high_harm" and review.harm.level not in {"high", "critical"}:
            continue
        if len(items) == limit:
            return SavedFeed(items=items, next_cursor=items[-1].item.id)
        items.append(SavedPost(item=_reader_item(item), review=review))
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
    claims = [claim.claim for _, claim in fact.material_claims() if claim.verdict not in {"opinion", "satire"}]
    text = LINK.sub(" ", " ".join([item.content_text, *claims]))
    return Counter(label for label, pattern in THEMES.items() if pattern.search(text))


EXAMPLE_LIMIT = 3


def _add_example(examples: list[str], post_id: str) -> None:
    if len(examples) < EXAMPLE_LIMIT and post_id not in examples:
        examples.append(post_id)


def _count_post_claims(archive: ArchiveStats, post_id: str, review: ItemReview, indices: list[int]) -> None:
    fact = review.fact_check
    composition = review.harm_composition
    risks = {r.claim_index: r for r in composition.claim_risks} if composition else {}
    sourced = fact.sources_checked and fact.verification_method == "web_sources"
    outcomes = set()
    for index in indices:
        claim = fact.claims[index]
        if claim.verdict != "unverifiable" and not (sourced and claim.source_urls):
            continue
        archive.claim_verdicts[claim.verdict] += 1
        outcomes.add(claim.verdict)
        if claim.verdict == "unverifiable":
            risk = risks.get(index)
            is_lie = risk is not None and risk.editorial_label == "lie"
            archive.editorial_lie_claims += is_lie
            archive.scored_unsupported_claims += risk is not None and risk.points > 0
            group = "editorial_lie" if is_lie else "unsupported"
            points = risk.points if risk else None
        else:
            group, points = claim.verdict, None
        sample = archive.samples.setdefault(group, [])
        _add_example(sample, post_id)
        if post_id in sample:
            examples = archive.claim_examples.setdefault(group, {})
            if post_id not in examples or (points or 0) > (examples[post_id].points or 0):
                examples[post_id] = ClaimExample(claim=claim.claim, claim_index=index, points=points)

    if not outcomes:
        return
    archive.posts_with_claims += 1
    archive.posts_with_disputed_claims += "disputed" in outcomes
    archive.posts_with_unsupported_claims += "unverifiable" in outcomes
    _add_example(archive.samples.setdefault("claims", []), post_id)
    if outcomes - {"supported"}:
        archive.posts_with_flagged_claims += 1
        _add_example(archive.samples.setdefault("flagged", []), post_id)
    if "unverifiable" in outcomes:
        _add_example(archive.samples.setdefault("unverifiable", []), post_id)


class PatternCounts:
    def __init__(self):
        self.mentions = Counter()
        self.post_counts = Counter()
        self.examples: dict[str, list[str]] = {}

    def add_post(self, post_id: str, mentions: Counter) -> None:
        self.mentions.update(mentions)
        self.post_counts.update(mentions.keys())
        for term in mentions:
            _add_example(self.examples.setdefault(term, []), post_id)

    def top(self, limit: int | None = 8, *, labels: dict[str, str] | None = None) -> list[Pattern]:
        ranked = [
            Pattern(label=labels[term] if labels else term, count=count,
                    post_count=self.post_counts[term], example_ids=self.examples[term])
            for term, count in self.mentions.items() if count > 1 and (labels is None or term in labels)
        ]
        return sorted(ranked, key=lambda row: (-row.count, row.label))[:limit]


def _word_usage(posts: Iterable[PostItem]) -> WordUsage:
    totals, name_posts = PatternCounts(), Counter()
    labels: dict[str, str] = {}
    example_ids = []
    text_posts = 0
    for post in posts:
        text = ENDORSEMENT_MODIFIERS.sub("", _word_text(post.content_text))
        words = list(POST_WORDS.finditer(text))
        if not words:
            continue
        text_posts += 1
        _add_example(example_ids, post.id)
        mentions = Counter()
        names, previous_end = set(), 0
        for match in words:
            raw = match.group()
            word = raw.casefold().removesuffix("'s")
            gap = text[previous_end:match.start()]
            within_sentence = previous_end and not any(mark in gap for mark in ".!?\n")
            previous_end = match.end()
            if word in WORD_FILLER or len(word) < 3 or "'" in word:
                continue
            term = TERM_PLURALS.get(word, word)
            if term not in labels or word == term:
                labels[term] = word
            mentions[term] += 1
            if within_sentence and raw[0].isupper() and raw[1:].islower():
                names.add(term)
        totals.add_post(post.id, mentions)
        name_posts.update(names)
    important = {term: label for term, label in labels.items() if
                 POLITICAL_TERMS.fullmatch(term) or name_posts[term] >= 2 or
                 any(theme.fullmatch(term) for theme in THEMES.values())}
    terms = totals.top(limit=None, labels=important)
    # Stable sorting preserves mention count and name as the tie breakers.
    by_posts = sorted(terms, key=lambda row: row.post_count, reverse=True)
    return WordUsage(text_posts=text_posts, terms=terms[:12], by_posts=by_posts[:12], example_ids=example_ids)


def _assertions(fact: FactReview) -> dict[tuple[str, ...], tuple[str | None, str]]:
    assertions = {}
    for _, claim in fact.material_claims():
        if claim.verdict in {"opinion", "satire"}:
            continue
        tokens = tuple(CLAIM_TOKENS.findall(unicodedata.normalize("NFKC", claim.claim).casefold().replace("’", "'")))
        if len(set(tokens) - COMMON) < 4 or len(tokens) < 6:
            continue
        verdict = claim.verdict if fact.sources_checked and claim.source_urls else None
        if tokens in assertions and assertions[tokens][0] != verdict:
            verdict = None
        assertions[tokens] = verdict, shorten(claim.claim, width=160, placeholder="…")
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


DatedPost = tuple[datetime, PostItem, ItemReview | None, list[int]]


def _period_stats(dated: list[DatedPost]) -> ArchiveStats:
    """Apply the same counting rules to each UTC week and the complete archive, newest first."""
    if not dated:
        return ArchiveStats()
    archive = ArchiveStats(observed_posts=len(dated), newest_post=dated[0][0], oldest_post=dated[-1][0])
    archive_scores = []
    for _, item, review, indices in dated:
        _add_example(archive.samples.setdefault("observed", []), item.id)
        if not review:
            continue
        _add_example(archive.samples.setdefault("reviewed", []), item.id)
        archive.reviewed_posts += 1
        if review.has_scored_evidence:
            level = review.harm.level
            archive_scores.append((review.harm.score, item.id))
            archive.harm_levels[level] += 1
            _add_example(archive.samples.setdefault("scored", []), item.id)
            _add_example(archive.samples.setdefault(level, []), item.id)
            if level in {"high", "critical"}:
                archive.high_harm_posts += 1
                _add_example(archive.samples.setdefault("high_harm", []), item.id)
        if indices:
            _count_post_claims(archive, item.id, review, indices)

    archive.scored_posts = len(archive_scores)
    if archive_scores:
        archive.average_harm = round(sum(score for score, _ in archive_scores) / archive.scored_posts, 1)
        archive_scores.sort()
        middle = len(archive_scores) // 2
        middle_posts = archive_scores[(len(archive_scores) - 1) // 2:middle + 1]
        archive.median_harm = median(score for score, _ in middle_posts)
        archive.samples["median"] = [post_id for _, post_id in middle_posts]
    return archive


def saved_editorial(store: ReviewRegistry | None = None) -> Editorial:
    dated: list[DatedPost] = []
    for item, review, body in _records(store or ReviewRegistry()):
        posted = _post_date(item)
        if not posted:
            continue
        if review and not review.publishable:
            review = None
        # Resolve attribution once, including image claims, for both reporting periods.
        indices = sorted(post_claim_indices(body, review.fact_check)) if review and review.has_post_claim else []
        dated.append((posted, item, review, indices))
    if not dated:
        return Editorial(weeks=[], callbacks={})
    dated.sort(key=lambda entry: (entry[0], int(entry[1].id)), reverse=True)

    archive = _period_stats(dated)
    latest = archive.newest_post.date()
    monday = latest - timedelta(days=latest.weekday())
    weeks = {monday - timedelta(weeks=i): [] for i in range(8)}
    for record in dated:
        posted = record[0]
        week = posted.date() - timedelta(days=posted.weekday())
        if week in weeks:
            weeks[week].append(record)
    seen: dict[tuple[str, ...], dict[tuple[bool, str | None], tuple[datetime, str, str]]] = {}
    similar = {}
    callbacks = {}
    for posted, item, review, _ in reversed(dated):
        if not review:
            continue
        candidates: list[tuple[int, datetime, str, Relation, str]] = []
        comparisons = []
        for tokens, (verdict, excerpt) in _assertions(review.fact_check).items():
            base, negative = _polarity(tokens)
            history = seen.setdefault(base, {})
            for (was_negative, earlier_verdict), (earlier, earlier_id, earlier_claim) in history.items():
                if earlier < posted:
                    if negative != was_negative:
                        candidates.append((3, earlier, earlier_id, "opposing_assertions", earlier_claim))
                    elif {verdict, earlier_verdict} == {"supported", "disputed"}:
                        candidates.append((2, earlier, earlier_id, "opposing_verdicts", earlier_claim))
                    else:
                        candidates.append((1, earlier, earlier_id, "repeated_claim", earlier_claim))
            history[negative, verdict] = posted, item.id, excerpt
            key = _similar_key(tokens)
            if key:
                comparisons.append((key, tokens, excerpt))
        find_similar = not candidates
        for key, tokens, excerpt in comparisons:
            bucket = similar.setdefault(key, {})
            if find_similar:
                for previous, (earlier, earlier_id, earlier_claim) in reversed(bucket.items()):
                    if earlier < posted and _similar_claim(tokens, previous):
                        candidates.append((0, earlier, earlier_id, "related_claim", earlier_claim))
                        break
            bucket.pop(tokens, None)
            bucket[tokens] = posted, item.id, excerpt
            if len(bucket) > 24:
                del bucket[next(iter(bucket))]
        if candidates:
            _, earlier, earlier_id, relation, excerpt = max(candidates)
            callbacks[item.id] = Callback(post_id=earlier_id, posted_at=earlier, relation=relation, claim_excerpt=excerpt)

    result = []
    for week, items in weeks.items():
        stats = _period_stats(items)
        themes, words = PatternCounts(), PatternCounts()
        for _, item, review, _ in items:
            if review:
                themes.add_post(item.id, _themes(item, review.fact_check))
                words.add_post(item.id, _words(item.content_text))
        samples = {key: stats.samples[key] for key in ("observed", "reviewed", "scored") if key in stats.samples}
        result.append(Week(starts_on=week, observed=stats.observed_posts, reviewed=stats.reviewed_posts,
                           scored=stats.scored_posts, average_harm=stats.average_harm, stats=stats,
                           themes=themes.top(), uppercase_words=words.top(), samples=samples))
    usage = _word_usage(item for items in weeks.values() for _, item, _, _ in items)

    # Send each example's public text once, even if it contributes to several different metrics.
    example_ids = set(usage.example_ids)
    for samples in [archive.samples, *(week.stats.samples for week in result)]:
        for ids in samples.values():
            example_ids.update(ids)
    for patterns in [usage.terms, usage.by_posts, *(week.themes + week.uppercase_words for week in result)]:
        for pattern in patterns:
            example_ids.update(pattern.example_ids)
    examples = {
        item.id: ExamplePost(posted_at=posted, reviewed=bool(review),
                             excerpt=shorten(item.content_text, width=120, placeholder="…"))
        for posted, item, review, _ in dated if item.id in example_ids
    }
    return Editorial(weeks=result, callbacks=callbacks, word_usage=usage, archive_stats=archive, examples=examples)
