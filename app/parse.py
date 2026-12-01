from __future__ import annotations

import re
from html import unescape
from typing import Any

from .models import AccountBrief, CommentItem, HarmScore, MediaItem, PostItem
from .public import public_safe
from .text import clean_text

_TAG_RE = re.compile(r"<[^>]+>")
_WS_RE = re.compile(r"\s+")


def html_to_text(html: str | None) -> str:
    if not html:
        return ""
    text = unescape(html)
    text = re.sub(r"<br\s*/?>", "\n", text, flags=re.I)
    text = re.sub(r"</p\s*>", "\n", text, flags=re.I)
    text = clean_text(_TAG_RE.sub("", text))
    text = _WS_RE.sub(" ", text).strip()
    return text


def account_brief(raw: dict[str, Any] | None) -> AccountBrief:
    if not raw:
        return AccountBrief()
    return AccountBrief(
        id=str(raw["id"]) if raw.get("id") is not None else None,
        username=raw.get("username"),
        acct=raw.get("acct"),
        display_name=raw.get("display_name"),
        url=raw.get("url"),
        verified=raw.get("verified"),
        avatar=raw.get("avatar_static") or raw.get("avatar"),
        header=raw.get("header_static") or raw.get("header"),
    )


def media_items(raw_list: Any) -> list[MediaItem]:
    if not isinstance(raw_list, list):
        return []
    out: list[MediaItem] = []
    for m in raw_list:
        if not isinstance(m, dict):
            continue
        out.append(
            MediaItem(
                id=str(m["id"]) if m.get("id") is not None else None,
                type=m.get("type"),
                url=m.get("url"),
                preview_url=m.get("preview_url"),
                description=m.get("description"),
            )
        )
    return out


def parse_post(raw: dict[str, Any], *, include_raw: bool = False) -> PostItem:
    html = raw.get("content") or ""
    return PostItem(
        id=str(raw["id"]),
        created_at=raw.get("created_at"),
        url=raw.get("url") or raw.get("uri"),
        visibility=raw.get("visibility"),
        language=raw.get("language"),
        content_html=html,
        content_text=html_to_text(html),
        media_attachments=media_items(raw.get("media_attachments")),
        replies_count=raw.get("replies_count"),
        reblogs_count=raw.get("reblogs_count"),
        favourites_count=raw.get("favourites_count"),
        account=account_brief(raw.get("account")),
        raw=public_safe(raw) if include_raw else None,
    )


def parse_comment(
    raw: dict[str, Any],
    harm: HarmScore,
    *,
    include_raw: bool = False,
) -> CommentItem:
    html = raw.get("content") or ""
    return CommentItem(
        id=str(raw["id"]),
        created_at=raw.get("created_at"),
        in_reply_to_id=(
            str(raw["in_reply_to_id"]) if raw.get("in_reply_to_id") else None
        ),
        visibility=raw.get("visibility"),
        language=raw.get("language"),
        url=raw.get("url") or raw.get("uri"),
        content_html=html,
        content_text=html_to_text(html),
        account=account_brief(raw.get("account")),
        favourites_count=raw.get("favourites_count"),
        reblogs_count=raw.get("reblogs_count"),
        replies_count=raw.get("replies_count"),
        raw=public_safe(raw) if include_raw else None,
        harm=harm,
        media_attachments=media_items(raw.get("media_attachments")),
    )
