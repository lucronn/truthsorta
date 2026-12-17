"""Rank saved reviews and collect each commenter's published replies."""
from __future__ import annotations

from collections import Counter, defaultdict
from datetime import datetime, timezone
import hashlib
import json
from typing import Annotated, Literal
import zlib

from pydantic import BaseModel, Field, PrivateAttr, ValidationError

from .cache import SCHEMA_VERSION
from .comment_selection import routine_reply
from .editorial import SavedComment
from .errors import ServiceError
from .models import AccountBrief, PostItem
from .review import compose_saved_review
from .review_models import FactReview, ItemReview, ReviewRequest
from .review_registry import (
    ReviewRegistry, account_handle, commenter_item_ids, input_key, is_trump_account, legacy_public_item, publication_key,
)
from .text import clean_text


AuthorKey = Annotated[str, Field(pattern=r"^(?:id:[0-9]{1,64}|acct:[A-Za-z0-9_.-]{1,64})$")]
COMMENTER_PAGE_SIZE = 20


class CommenterProfile(BaseModel):
    account: AccountBrief
    total: int
    items: list[SavedComment]
    next_cursor: str | None = None


class CommenterPattern(BaseModel):
    kind: Literal["claim_driven", "lower_harm_replies", "targeted_abuse", "recurring_harm"]
    count: int = Field(ge=1)


class RankingEntry(BaseModel):
    rank: int = 0
    item: PostItem
    parent: PostItem | None = None
    review: ItemReview
    factuality_points: int
    disputed_claims: int
    mixed_claims: int
    unverified_claims: int
    harmful_comments: int = 0
    avatar_available: bool
    commenter_pattern: CommenterPattern | None = None


class RankedCommenters(BaseModel):
    items: list[RankingEntry] = Field(max_length=COMMENTER_PAGE_SIZE)
    next_cursor: str | None = None


class RankingCoverage(BaseModel):
    posts_observed: int = 0
    posts_reviewed: int = 0
    comments_observed: int = 0
    comments_reviewed: int = 0
    excluded_reviews: int = 0
    harmful_commenters: int = 0
    oldest_post: str | None = None
    newest_post: str | None = None


class Rankings(BaseModel):
    untruthful_posts: list[RankingEntry] = Field(default_factory=list, max_length=20)
    harmful_posts: list[RankingEntry] = Field(default_factory=list, max_length=20)
    commenters: list[RankingEntry] = Field(default_factory=list, max_length=COMMENTER_PAGE_SIZE)
    commenters_next_cursor: str | None = None
    _commenter_pages: dict[str, bytes] = PrivateAttr(default_factory=dict)
    coverage: RankingCoverage = Field(default_factory=RankingCoverage)
    generated_at: str
    scope: str = "These rankings cover saved reviews. Replies come from the first 100 available in each opened Trump thread."
    methodology: dict[str, str] = Field(default_factory=lambda: {
        "untruthful": "Factuality risk runs from 0 to 60. Each distinct claim carries half the weight of the last. Unsupported claims start at 5 points, or 10 after research. TruthSorta rates a presidential assertion still unsupported after completed research “Lie” at 20 points. Intent requires separate evidence. Stakes, citations and linked harm affect the total. Ties use combined harm, then the newest item ID.",
        "harmful": "Combined harm (0–100) includes content, factuality risk and presidential reach. Ties use higher factuality risk, then the newest post ID.",
        "commenters": "Each account enters once with its highest-scoring qualifying reply. Ties use higher factuality risk, then the newest reply ID. The Latin terms describe findings in that account’s reviewed replies.",
    })

    def rank_commenters(self, grouped: dict[str, list[RankingEntry]]) -> None:
        """Keep the first page public and compress the remainder as independent responses."""
        self.coverage.harmful_commenters = len(grouped)
        prefix = hashlib.sha256()
        cursor = None
        rows = []
        for rank, (account, entries) in enumerate(grouped.items(), 1):
            winner = entries[0]
            rows.append(winner.model_copy(update={
                "rank": rank,
                "harmful_comments": len(entries),
                "commenter_pattern": _commenter_pattern(entries),
            }))
            # Changes below the reader's position should not invalidate their cursor.
            prefix.update(json.dumps([account, winner.item.id, winner.review.harm.score, winner.factuality_points]).encode())
            if len(rows) < COMMENTER_PAGE_SIZE and rank < len(grouped):
                continue
            next_cursor = prefix.hexdigest() if rank < len(grouped) else None
            if cursor is None:
                self.commenters = rows
                self.commenters_next_cursor = next_cursor
            else:
                page = RankedCommenters(items=rows, next_cursor=next_cursor)
                self._commenter_pages[cursor] = zlib.compress(page.model_dump_json().encode(), level=1)
            cursor = next_cursor
            rows = []

    def commenter_page(self, cursor: str) -> bytes | None:
        page = self._commenter_pages.get(cursor)
        return zlib.decompress(page) if page else None


_TARGETED_ABUSE = {
    "harassment", "harassment_campaign", "extreme_hostility", "doxxing",
    "direct_violence", "credible_threat_language", "incitement", "hate_slur",
    "coded_hate", "dog_whistle", "dehumanization", "scapegoating",
    "exclusionary_rhetoric", "conspiratorial_targeting",
}


def _commenter_pattern(entries: list[RankingEntry]) -> CommenterPattern | None:
    elevated_threads = {e.parent.id for e in entries if e.review.harm.score >= 25}
    if len(elevated_threads) >= 3:
        return CommenterPattern(kind="recurring_harm", count=len(elevated_threads))

    claim_driven = sum(
        e.factuality_points >= 15 and e.review.harm_composition.content_score < min(25, e.factuality_points)
        for e in entries
    )
    if claim_driven * 2 >= len(entries):
        return CommenterPattern(kind="claim_driven", count=claim_driven)

    lower_harm = sum(e.review.harm.score < 25 and e.factuality_points == 0 for e in entries)
    if lower_harm >= 3 and lower_harm * 2 > len(entries):
        return CommenterPattern(kind="lower_harm_replies", count=lower_harm)

    targeted = sum(any(
        f.target and f.status == "identified" and f.category in _TARGETED_ABUSE
        for f in e.review.fact_check.content_harm.findings
    ) for e in entries)
    return CommenterPattern(kind="targeted_abuse", count=targeted) if targeted else None


def _review_snapshot(store: ReviewRegistry, coverage: RankingCoverage, author_key: str | None):
    # One consistent read snapshot; no N+1 score lookups or cache mutations.
    with store._connection() as db:
        db.execute("BEGIN")
        scope, params = "", ()
        if author_key:
            # Include only this account's candidate replies and their parent posts.
            ids = json.dumps(list(commenter_item_ids(db, author_key)))
            scope = """WHERE o.item_id IN (
                SELECT value FROM json_each(?)
                UNION SELECT CASE WHEN json_valid(input_json) THEN json_extract(input_json,'$.post_id') END
                FROM observed_items WHERE item_id IN (SELECT value FROM json_each(?)))"""
            params = (ids, ids)
        rows = db.execute(f"""SELECT o.item_id,o.input_json,b.input_key AS bound_input,
            b.result_key,d.input_key AS display_input,d.payload AS display_json
            FROM observed_items o LEFT JOIN item_reviews b USING(item_id)
            LEFT JOIN item_display d USING(item_id) {scope}""", params)
        observed = {}
        unbound = {}
        for row in rows:
            try:
                body = ReviewRequest.model_validate_json(row["input_json"])
                if body.item_id != row["item_id"]:
                    raise ValueError("Mismatched identity")
                digest = input_key(body)
                item = legacy_public_item(body)
                if row["display_json"] and row["display_input"] == digest:
                    item = PostItem.model_validate_json(row["display_json"])
                    if item.id != body.item_id or item.content_text != clean_text(body.text):
                        raise ValueError("Mismatched display")
                    item = item.model_copy(update={"raw": None, "content_html": ""})
                if item.visibility not in (None, "public"):
                    continue
                candidates = ()
                if not (author_key and body.item_type == "post"):
                    if row["result_key"] and row["bound_input"] == digest:
                        candidates = (row["result_key"],)
                    elif row["bound_input"] is None:
                        unbound[body.item_id] = (publication_key(body, digest), digest)
                observed[row["item_id"]] = (body, item, candidates)
            except (ValidationError, ValueError, TypeError):
                coverage.excluded_reviews += 1
        if unbound:
            alias_keys = [key for pair in unbound.values() for key in pair]
            aliases = dict(db.execute("""SELECT input_key,result_key FROM review_aliases
                WHERE input_key IN (SELECT value FROM json_each(?))""", (json.dumps(alias_keys),)))
            for item_id, pair in unbound.items():
                body, item, _ = observed[item_id]
                observed[item_id] = (body, item, tuple(aliases.get(key, key) for key in pair))
        results = {}
        # Bound query sizes and fetch only current observed revisions.
        keys = list({key for _, _, candidates in observed.values() for key in candidates})
        for start in range(0, len(keys), 500):
            batch = keys[start:start + 500]
            placeholders = ",".join("?" for _ in batch)
            results.update((row["key"], row) for row in db.execute(
                f"SELECT key,payload,schema_version FROM results WHERE kind='sourced-review' AND key IN ({placeholders})", batch))
    return observed, results


def _saved_entries(store: ReviewRegistry, coverage: RankingCoverage, author_key: str | None = None):
    observed, results = _review_snapshot(store, coverage, author_key)
    trump_posts = {id: item for id, (body, item, _) in observed.items() if body.item_type == "post" and is_trump_account(item)}
    dates = sorted(p.created_at for p in trump_posts.values() if p.created_at)
    coverage.oldest_post = dates[0] if dates else None
    coverage.newest_post = dates[-1] if dates else None
    posts, comments = [], []
    handle_ids = defaultdict(set)
    for body, item, candidates in observed.values():
        is_post = body.item_type == "post"
        if is_post and author_key:
            continue
        # A reused handle is ambiguous even when one account has no harmful replies.
        handle = account_handle(item.account)
        if not is_post and item.account.id and handle:
            handle_ids[handle].add(item.account.id)
        parent = None if is_post else trump_posts.get(body.post_id)
        if (is_post and item.id not in trump_posts) or (not is_post and parent is None):
            continue
        field = "posts_observed" if is_post else "comments_observed"
        setattr(coverage, field, getattr(coverage, field) + 1)
        cached = next((results[key] for key in candidates if key in results), None)
        if not cached or cached["schema_version"] != SCHEMA_VERSION:
            coverage.excluded_reviews += 1
            continue
        try:
            fact = FactReview.model_validate_json(cached["payload"], strict=True)
            review = compose_saved_review(body, fact, persist_grade=False, archive_path=store.path)
        except (ValidationError, ValueError, TypeError):
            coverage.excluded_reviews += 1
            continue
        if not review.publishable:
            coverage.excluded_reviews += 1
            continue
        field = "posts_reviewed" if is_post else "comments_reviewed"
        setattr(coverage, field, getattr(coverage, field) + 1)
        if review.disposition != "show":
            continue
        counts = Counter(c.verdict for _, c in review.fact_check.material_claims())
        entry = RankingEntry(item=item, parent=parent, review=review,
                             factuality_points=review.harm_composition.factuality_risk,
                             disputed_claims=counts["disputed"], mixed_claims=counts["mixed"],
                             unverified_claims=counts["unverifiable"], avatar_available=bool(item.account.avatar))
        if is_post:
            posts.append(entry)
        elif ((item.account.id or handle) and not is_trump_account(item)
              and not routine_reply(body.text, has_media=body.media_present or bool(body.image_urls))):
            comments.append(entry)
    return posts, comments, handle_ids


def _author_key(account: AccountBrief, handle_ids: dict[str, set[str]]) -> str:
    if account.id:
        return "id:" + account.id
    handle = account_handle(account)
    known = handle_ids.get(handle, set())
    return "id:" + next(iter(known)) if len(known) == 1 else "acct:" + handle


def saved_commenter_profile(author_key: str, limit: int = 20, cursor: str | None = None,
                            store: ReviewRegistry | None = None) -> CommenterProfile:
    _, comments, handle_ids = _saved_entries(store or ReviewRegistry(), RankingCoverage(), author_key)
    if author_key.startswith("acct:"):
        author_key = _author_key(AccountBrief(acct=author_key[5:]), handle_ids)
    entries = [e for e in comments if _author_key(e.item.account, handle_ids) == author_key]
    if not entries:
        raise ServiceError("not_found")
    # Status IDs are chronological. Keyset pagination stays stable as new replies arrive.
    entries.sort(key=lambda e: (len(e.item.id), e.item.id), reverse=True)
    account = next((e.item.account for e in entries if e.item.account.id), entries[0].item.account)
    remaining = [e for e in entries if cursor is None or (len(e.item.id), e.item.id) < (len(cursor), cursor)]
    items = [SavedComment(item=e.item, parent=e.parent, review=e.review) for e in remaining[:limit]]
    return CommenterProfile(account=account, total=len(entries), items=items,
                            next_cursor=items[-1].item.id if len(remaining) > limit else None)


def saved_rankings(store: ReviewRegistry | None = None) -> Rankings:
    result = Rankings(generated_at=datetime.now(timezone.utc).isoformat())
    posts, comments, handle_ids = _saved_entries(store or ReviewRegistry(), result.coverage)

    def harm_order(entry):
        return (-entry.review.harm.score, -entry.factuality_points, -int(entry.item.id))

    def ranked(entries):
        return [entry.model_copy(update={"rank": i + 1}) for i, entry in enumerate(entries[:20])]

    result.harmful_posts = ranked(sorted(posts, key=harm_order))
    result.untruthful_posts = ranked(sorted((p for p in posts if p.factuality_points > 0),
                                           key=lambda p: (-p.factuality_points, -p.review.harm.score, -int(p.item.id))))
    grouped = {}
    for entry in sorted(comments, key=harm_order):
        grouped.setdefault(_author_key(entry.item.account, handle_ids), []).append(entry)
    result.rank_commenters(grouped)
    return result
