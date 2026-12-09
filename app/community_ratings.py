"""Anonymous, changeable reader assessments of harm on published items."""
from __future__ import annotations

import hashlib
import sqlite3
from typing import Literal, get_args

from pydantic import UUID4, BaseModel, ConfigDict, Field

from .cache import ResultCache
from .editorial import saved_archive_comment, saved_archive_post
from .errors import ServiceError
from .models import StatusID
from .review_registry import ReviewRegistry
from .settings import get_settings


RatingLevel = Literal["none", "low", "moderate", "high"]


class RatingLookup(BaseModel):
    model_config = ConfigDict(extra="forbid")
    item_ids: list[StatusID] = Field(min_length=1, max_length=50)
    browser_id: UUID4 | None = None


class CommunityVote(BaseModel):
    model_config = ConfigDict(extra="forbid")
    level: RatingLevel
    browser_id: UUID4


class RatingSummary(BaseModel):
    counts: dict[RatingLevel, int] = Field(default_factory=lambda: dict.fromkeys(get_args(RatingLevel), 0))
    total: int = 0
    your_rating: RatingLevel | None = None


class RatingSummaries(BaseModel):
    items: dict[str, RatingSummary]


def _voter(item_id: str, browser_id: UUID4) -> str:
    return hashlib.sha256(f"community-rating:{item_id}:{browser_id}".encode()).hexdigest()


def _summaries(db: sqlite3.Connection, item_ids: list[str], browser_id: UUID4 | None) -> RatingSummaries:
    items = {item_id: RatingSummary() for item_id in item_ids}
    if db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='community_harm_ratings'").fetchone():
        values = ",".join("(?,?)" for _ in items)
        params = []
        for item_id in items:
            viewer = _voter(item_id, browser_id) if browser_id else None
            params.extend((item_id, viewer))
        rows = db.execute(f"""WITH requested(item_id, viewer) AS (VALUES {values})
            SELECT r.item_id, r.level, count(*), max(r.voter=requested.viewer)
            FROM requested JOIN community_harm_ratings r USING(item_id)
            GROUP BY r.item_id, r.level""", params)
        for item_id, level, count, mine in rows:
            summary = items[item_id]
            summary.counts[level] = count
            summary.total += count
            if mine:
                summary.your_rating = level
    return RatingSummaries(items=items)


def lookup_ratings(body: RatingLookup, store: ResultCache | None = None) -> RatingSummaries:
    # The aggregate needs only vote rows, even for cards with large evidence files.
    store = store or ResultCache(get_settings().cache_path)
    with store._connection() as db:
        return _summaries(db, body.item_ids, body.browser_id)


def record_rating(item_id: str, vote: CommunityVote, store: ReviewRegistry | None = None) -> RatingSummary:
    store = store or ReviewRegistry()
    # Keep the eligibility check and vote in the same write transaction. An edit
    # to the observed item cannot invalidate its published review mid-vote.
    with store._connection(write=True) as db:
        item = store.observed(item_id)
        if item.item_type == "comment":
            if item.post_id is None:
                raise ServiceError("comment_not_found")
            saved_archive_comment(item.post_id, item_id, store)
        else:
            saved_archive_post(item_id, store)
        db.execute("""CREATE TABLE IF NOT EXISTS community_harm_ratings (
            item_id TEXT NOT NULL,
            voter TEXT NOT NULL,
            level TEXT NOT NULL CHECK(level IN ('none','low','moderate','high')),
            PRIMARY KEY (item_id, voter)
        ) WITHOUT ROWID""")
        db.execute("""INSERT INTO community_harm_ratings(item_id,voter,level) VALUES(?,?,?)
            ON CONFLICT(item_id,voter) DO UPDATE SET level=excluded.level
            WHERE level<>excluded.level""", (item_id, _voter(item_id, vote.browser_id), vote.level))
        return _summaries(db, [item_id], vote.browser_id).items[item_id]
