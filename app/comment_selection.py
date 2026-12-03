"""Conservative whole-message exclusions; unknown symbols remain reviewable."""
import json
import re
import unicodedata
from collections import defaultdict
from pathlib import Path

from .models import CommentCoverage, PostItem
from .text import clean_text
from pydantic import BaseModel, Field

POLICY = json.loads(Path(__file__).with_name("comment_policy.json").read_text())


def routine_reply(text: str, *, has_media: bool = False) -> bool:
    if has_media:
        return False
    value = unicodedata.normalize("NFKC", clean_text(text)).lower().strip()
    for decoration in sorted(POLICY["decoration"], key=len, reverse=True):
        value = value.replace(decoration, " ")
    value = re.sub("[" + re.escape(POLICY["punctuation"]) + r"\s]+", " ", value).strip()
    return not value or value in POLICY["phrases"]


class RelatedComment(BaseModel):
    id: str = Field(max_length=64)
    author: str = Field(max_length=200)
    text: str = Field(max_length=2000)


class CommentCandidate(PostItem):
    related_comments: list[RelatedComment] = Field(default_factory=list, max_length=6)


class CandidatePage(BaseModel):
    post_id: str
    comments: list[CommentCandidate]
    comments_total: int
    comments_fetched: int
    comments_returned: int
    comments_skipped: int
    comments_coverage: CommentCoverage


def candidates(posts: list[PostItem]) -> list[CommentCandidate]:
    selected = [CommentCandidate(**p.model_dump()) for p in posts
                if not routine_reply(p.content_text, has_media=bool(p.media_attachments))]
    groups = defaultdict(list)
    for comment in selected:
        # Only exact substantive repetition is reported, never inferred coordination.
        normalized = " ".join(comment.content_text.lower().split())
        if len(normalized) >= 30:
            groups[normalized].append(comment)
    for group in groups.values():
        if len({c.account.id or c.account.acct for c in group if c.account.id or c.account.acct}) < 2:
            continue
        for comment in group:
            own = comment.account.id or comment.account.acct
            others = sorted((c for c in group if c.id != comment.id and
                             (c.account.id or c.account.acct) and (c.account.id or c.account.acct) != own), key=lambda c: c.id)
            comment.related_comments = [RelatedComment(id=c.id, author=(c.account.acct or c.account.id or "")[:200],
                                                        text=c.content_text[:2000]) for c in others[:6]]
    return selected
