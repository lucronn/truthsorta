"""Rank completed, unchanged saved reviews. No inference or upstream I/O."""
from __future__ import annotations

from collections import Counter
from datetime import datetime, timezone
from typing import Literal

from pydantic import BaseModel, Field, ValidationError

from .cache import SCHEMA_VERSION
from .comment_selection import routine_reply
from .models import PostItem
from .review import compose_saved_review
from .review_models import FactReview, ItemReview, ReviewRequest
from .review_registry import ReviewRegistry, input_key, is_trump_account, legacy_public_item, publication_key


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
    commenters: list[RankingEntry] = Field(default_factory=list, max_length=20)
    coverage: RankingCoverage = Field(default_factory=RankingCoverage)
    generated_at: str
    scope: str = "These rankings cover saved reviews. Replies come from the first 100 available in each opened Trump thread."
    methodology: dict[str, str] = Field(default_factory=lambda: {
        "untruthful": "Factuality risk runs from 0 to 60. Each distinct claim carries half the weight of the last. Unsupported claims start at 5 points, or 10 after research. TruthSorta rates a presidential assertion still unsupported after completed research “Lie (editorial)” at 20 points. Intent remains unknown. Stakes, citations and linked harm affect the total. Ties use combined harm, then the newest item ID.",
        "harmful": "Combined harm (0–100) includes content, factuality risk and presidential reach. Ties use higher factuality risk, then the newest post ID.",
        "commenters": "Each account enters once with its highest-scoring qualifying reply. Ties use higher factuality risk, then the newest reply ID. The Latin terms describe findings in that account’s reviewed replies.",
    })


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


def saved_rankings(store: ReviewRegistry | None = None) -> Rankings:
    store = store or ReviewRegistry()
    result = Rankings(generated_at=datetime.now(timezone.utc).isoformat())
    # One consistent read snapshot; no N+1 score lookups or cache mutations.
    with store._connection() as db:
        db.execute("BEGIN")
        rows = db.execute("""SELECT o.item_id,o.input_json,b.input_key AS bound_input,
            b.result_key,d.input_key AS display_input,d.payload AS display_json
            FROM observed_items o LEFT JOIN item_reviews b USING(item_id)
            LEFT JOIN item_display d USING(item_id)""").fetchall()
        aliases = dict(db.execute("SELECT input_key,result_key FROM review_aliases"))
        observed = {}
        keys = set()
        for row in rows:
            try:
                body = ReviewRequest.model_validate_json(row["input_json"])
                if body.item_id != row["item_id"]:
                    raise ValueError("Mismatched identity")
                digest = input_key(body)
                item = legacy_public_item(body)
                if row["display_json"] and row["display_input"] == digest:
                    item = PostItem.model_validate_json(row["display_json"])
                scoped = publication_key(body, digest)
                candidates = (row["result_key"],) if row["result_key"] else (aliases.get(scoped, scoped), aliases.get(digest, digest))
                if row["bound_input"] and row["bound_input"] != digest:
                    candidates = ()
                keys.update(candidates)
                observed[row["item_id"]] = (body, item, candidates)
            except (ValidationError, ValueError, TypeError):
                result.coverage.excluded_reviews += 1
        results = {}
        # Bound query sizes and fetch only current observed revisions.
        keys = list(keys)
        for start in range(0, len(keys), 500):
            batch = keys[start:start + 500]
            placeholders = ",".join("?" for _ in batch)
            results.update((row["key"], row) for row in db.execute(
                f"SELECT key,payload,schema_version FROM results WHERE kind='sourced-review' AND key IN ({placeholders})", batch))

    trump_posts = {id: item for id, (body, item, _) in observed.items() if body.item_type == "post" and is_trump_account(item)}
    dates = sorted(p.created_at for p in trump_posts.values() if p.created_at)
    result.coverage.oldest_post = dates[0] if dates else None
    result.coverage.newest_post = dates[-1] if dates else None
    posts, comments = [], []
    for body, item, candidates in observed.values():
        is_post = body.item_type == "post"
        parent = None if is_post else trump_posts.get(body.post_id)
        if (is_post and item.id not in trump_posts) or (not is_post and parent is None):
            continue
        field = "posts_observed" if is_post else "comments_observed"
        setattr(result.coverage, field, getattr(result.coverage, field) + 1)
        cached = next((results[key] for key in candidates if key in results), None)
        if not cached or cached["schema_version"] != SCHEMA_VERSION:
            result.coverage.excluded_reviews += 1
            continue
        try:
            fact = FactReview.model_validate_json(cached["payload"], strict=True)
            review = compose_saved_review(body, fact, persist_grade=False, archive_path=store.path)
        except (ValidationError, ValueError, TypeError):
            result.coverage.excluded_reviews += 1
            continue
        if not review.publishable:
            result.coverage.excluded_reviews += 1
            continue
        field = "posts_reviewed" if is_post else "comments_reviewed"
        setattr(result.coverage, field, getattr(result.coverage, field) + 1)
        if review.disposition != "show":
            continue
        counts = Counter(c.verdict for c in review.fact_check.claims)
        entry = RankingEntry(item=item, parent=parent, review=review,
                             factuality_points=review.harm_composition.factuality_risk,
                             disputed_claims=counts["disputed"], mixed_claims=counts["mixed"],
                             unverified_claims=counts["unverifiable"], avatar_available=bool(item.account.avatar))
        if is_post:
            posts.append(entry)
        elif (item.account.id or item.account.acct) and not is_trump_account(item) and not routine_reply(body.text, has_media=body.media_present or bool(body.image_urls)):
            comments.append(entry)

    def harm_order(entry):
        return (-entry.review.harm.score, -entry.factuality_points, -int(entry.item.id))

    def ranked(entries):
        return [entry.model_copy(update={"rank": i + 1}) for i, entry in enumerate(entries[:20])]

    result.harmful_posts = ranked(sorted(posts, key=harm_order))
    result.untruthful_posts = ranked(sorted((p for p in posts if p.factuality_points > 0),
                                           key=lambda p: (-p.factuality_points, -p.review.harm.score, -int(p.item.id))))
    # Resolve legacy handle-only records to known IDs when unambiguous.
    handle_ids = {}
    for entry in comments:
        account = entry.item.account
        if account.id and account.acct:
            handle_ids.setdefault(account.acct.lower(), set()).add(account.id)
    def author_key(entry):
        account = entry.item.account
        known = handle_ids.get((account.acct or "").lower(), set())
        return "id:" + account.id if account.id else "id:" + next(iter(known)) if len(known) == 1 else "acct:" + account.acct.lower()
    grouped = {}
    for entry in sorted(comments, key=harm_order):
        grouped.setdefault(author_key(entry), []).append(entry)
    result.coverage.harmful_commenters = len(grouped)
    result.commenters = ranked([
        entries[0].model_copy(update={
            "harmful_comments": len(entries),
            "commenter_pattern": _commenter_pattern(entries),
        })
        for entries in list(grouped.values())[:20]
    ])
    return result
