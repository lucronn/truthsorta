from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from typing import Any
from urllib.parse import parse_qs, urlparse

from .budget import remaining
from .errors import ServiceError
from .http_transport import request as http_request
from .models import CommentCoverage
from .session import get_access_token
from .settings import get_settings

DEFAULT_ACCT = "realDonaldTrump"
_ID = re.compile(r"^[0-9]{1,64}$")


class TruthClientError(ServiceError):
    def __init__(self, code="truth_failed", *, status: int | None = None):
        super().__init__(code)
        self.upstream_status = status


@dataclass
class Descendants:
    rows: list[dict] = field(default_factory=list)
    coverage: CommentCoverage = field(default_factory=CommentCoverage)

    @property
    def error(self) -> str | None:
        return self.coverage.error_code


def _identifier(value: str) -> str:
    if not _ID.fullmatch(value):
        raise ServiceError("invalid_request")
    return value


class TruthClient:
    def close(self) -> None:
        pass

    def _get(self, path: str, *, auth=False, params: dict[str, Any] | None = None):
        cfg = get_settings()
        headers = {"Accept": "application/json", "Origin": cfg.truth_base,
                   "Referer": cfg.truth_base + "/",
                   "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"}
        token = get_access_token() if auth else None
        for attempt in range(2 if auth else 1):
            remaining(12)
            if token:
                headers["Authorization"] = "Bearer " + token
            try:
                status, hdrs, raw = http_request("GET", cfg.truth_base + path, headers=headers, params=params)
            except ServiceError:
                raise
            except Exception:
                raise TruthClientError() from None
            if auth and status == 401 and attempt == 0:
                token = get_access_token(rejected_token=token)
                continue
            if status >= 300:
                code = "post_not_found" if status == 404 and path.startswith("/api/v1/statuses/") else "truth_failed"
                if auth and status == 401:
                    code = "session_unauthorized"
                raise TruthClientError(code, status=status)
            try:
                return json.loads(raw), {"link": hdrs.get("link") or ""}
            except (ValueError, TypeError):
                raise TruthClientError("truth_invalid_response") from None
        raise TruthClientError("session_unauthorized", status=401)

    def lookup_account(self, acct: str = DEFAULT_ACCT) -> dict:
        cfg = get_settings()
        if acct.lower() in {cfg.truth_acct.lower(), "realdonaldtrump"}:
            return {"id": _identifier(cfg.truth_account_id), "acct": acct, "username": acct}
        data, _ = self._get("/api/v1/accounts/lookup", params={"acct": acct})
        if not isinstance(data, dict) or not _ID.fullmatch(str(data.get("id", ""))):
            raise TruthClientError("truth_invalid_response")
        return data

    def account_statuses(self, account_id: str, *, limit=20, max_id: str | None = None, exclude_replies=True) -> list[dict]:
        params = {"limit": min(max(limit, 1), 40), "exclude_replies": str(exclude_replies).lower()}
        if max_id is not None:
            params["max_id"] = _identifier(max_id)
        data, _ = self._get(f"/api/v1/accounts/{_identifier(account_id)}/statuses", params=params)
        if not isinstance(data, list) or any(not self._valid_row(row) for row in data):
            raise TruthClientError("truth_invalid_response")
        return data

    @staticmethod
    def _valid_row(row) -> bool:
        return isinstance(row, dict) and bool(_ID.fullmatch(str(row.get("id", "")))) and isinstance(row.get("content"), str)

    def status(self, status_id: str) -> dict:
        data, _ = self._get(f"/api/v1/statuses/{_identifier(status_id)}")
        if not self._valid_row(data):
            raise TruthClientError("truth_invalid_response")
        return data

    def descendants(self, status_id: str, *, sort="trending", max_pages=10, limit_hint=40, limit_total: int | None = None) -> Descendants:
        path = f"/api/v2/statuses/{_identifier(status_id)}/context/descendants"
        params = {"sort": sort, "limit": limit_hint}
        result = Descendants()
        seen_ids, seen_cursors = set(), set()
        invalid_rows = False
        for _ in range(max_pages):
            try:
                remaining(12)
                data, meta = self._get(path, auth=True, params=params)
            except ServiceError as exc:
                auth_error = exc.code in {"session_unavailable", "session_unauthorized"}
                result.coverage.complete = False
                result.coverage.error_code = exc.code
                result.coverage.stop_reason = "auth_required" if auth_error else "budget_exhausted" if exc.code == "deadline_exceeded" else "upstream_error"
                return result
            result.coverage.pages_fetched += 1
            if not isinstance(data, list):
                result.coverage.complete = False
                result.coverage.stop_reason = "upstream_error"
                result.coverage.error_code = "truth_invalid_response"
                return result
            for row in data:
                if not self._valid_row(row):
                    invalid_rows = True
                    continue
                sid = str(row["id"])
                if sid not in seen_ids:
                    seen_ids.add(sid)
                    result.rows.append(row)
                if limit_total is not None and len(result.rows) >= limit_total:
                    result.coverage.complete = False
                    result.coverage.stop_reason = "comment_limit"
                    return result
            try:
                cursor = _next_comment_cursor(meta.get("link") or "")
            except ValueError:
                result.coverage.complete = False
                result.coverage.stop_reason = "upstream_error"
                result.coverage.error_code = "truth_invalid_response"
                return result
            if cursor is None:
                if invalid_rows:
                    result.coverage.complete = False
                    result.coverage.stop_reason = "invalid_rows"
                    result.coverage.error_code = "truth_invalid_response"
                return result
            if cursor in seen_cursors or (cursor[0] == "offset" and int(cursor[1]) <= int(params.get("offset", 0))):
                result.coverage.complete = False
                result.coverage.stop_reason = "repeated_cursor"
                return result
            seen_cursors.add(cursor)
            params = {"sort": sort, "limit": min(limit_hint, limit_total - len(result.rows)) if limit_total else limit_hint, cursor[0]: cursor[1]}
        result.coverage.complete = False
        result.coverage.stop_reason = "max_pages"
        return result


def _next_comment_cursor(link_header: str) -> tuple[str, str] | None:
    for part in link_header.split(","):
        if not re.search(r'rel\s*=\s*"?next\b', part):
            continue
        match = re.search(r"<([^>]+)>", part)
        if not match:
            raise ValueError("Invalid pagination link")
        query = parse_qs(urlparse(match[1]).query)
        names = [name for name in ("max_id", "offset") if name in query]
        if len(names) != 1 or len(query[names[0]]) != 1:
            raise ValueError("Invalid pagination cursor")
        name = names[0]
        cursor = query[name][0]
        if not _ID.fullmatch(cursor) or (name == "offset" and len(cursor) > 9):
            raise ValueError("Invalid pagination cursor")
        return name, cursor
    return None


def _next_max_id_from_link(link_header: str) -> str | None:
    """Compatibility helper for callers that expect only a status-ID cursor."""
    cursor = _next_comment_cursor(link_header)
    if cursor and cursor[0] != "max_id":
        raise ValueError("Invalid pagination cursor")
    return cursor[1] if cursor else None
