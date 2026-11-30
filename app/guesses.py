"""Anonymous harm guesses. The public view returns counts, never voter IDs."""
from __future__ import annotations

import hashlib
import sqlite3

from pydantic import UUID4, BaseModel, ConfigDict

from .editorial import saved_archive_post
from .models import HARM_ORDINAL, HarmLevelName
from .review_registry import ReviewRegistry


class HarmGuess(BaseModel):
    model_config = ConfigDict(extra="forbid")
    level: HarmLevelName
    browser_id: UUID4


class GuessConsensus(BaseModel):
    counts: dict[HarmLevelName, int]
    total: int


class RecordedGuess(GuessConsensus):
    your_guess: HarmLevelName


def _counts(db: sqlite3.Connection, post_id: str) -> dict[HarmLevelName, int]:
    counts = dict.fromkeys(HARM_ORDINAL, 0)
    counts.update(db.execute(
        "SELECT level,count(*) FROM harm_guesses WHERE post_id=? GROUP BY level", (post_id,),
    ).fetchall())
    return counts


def guess_consensus(post_id: str, store: ReviewRegistry | None = None) -> GuessConsensus:
    store = store or ReviewRegistry()
    saved_archive_post(post_id, store)
    with store._connection() as db:
        exists = db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='harm_guesses'").fetchone()
        counts = _counts(db, post_id) if exists else dict.fromkeys(HARM_ORDINAL, 0)
    return GuessConsensus(counts=counts, total=sum(counts.values()))


def record_guess(post_id: str, guess: HarmGuess, store: ReviewRegistry | None = None) -> RecordedGuess:
    store = store or ReviewRegistry()
    saved_archive_post(post_id, store)
    voter = hashlib.sha256(f"{post_id}:{guess.browser_id}".encode()).hexdigest()
    with store._connection(write=True) as db:
        db.execute("""CREATE TABLE IF NOT EXISTS harm_guesses (
            post_id TEXT NOT NULL,
            voter TEXT NOT NULL,
            level TEXT NOT NULL CHECK(level IN ('none','low','medium','high','critical')),
            PRIMARY KEY (post_id, voter)
        ) WITHOUT ROWID""")
        db.execute("""INSERT INTO harm_guesses(post_id,voter,level) VALUES(?,?,?)
            ON CONFLICT(post_id,voter) DO NOTHING""", (post_id, voter, guess.level))
        level = db.execute("SELECT level FROM harm_guesses WHERE post_id=? AND voter=?", (post_id, voter)).fetchone()[0]
        counts = _counts(db, post_id)
    return RecordedGuess(counts=counts, total=sum(counts.values()), your_guess=level)
