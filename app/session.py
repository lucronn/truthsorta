"""Server-only OAuth session with coordinated recovery after a rejected token."""
from __future__ import annotations

import json
import os
import threading
import time
from contextlib import contextmanager

from .budget import remaining
from .errors import ServiceError
from .http_transport import request as http_request
from .settings import get_settings

_DEFAULT_CLIENT_ID = "9X1Fdd-pxNsAgEDNi_SfhJWi8T-vLuV2WVzKIbkTCw4"
_DEFAULT_CLIENT_SECRET = ""

_lock = threading.Lock()
_access_token: str | None = None
_obtained_at: float | None = None
_last_error: str | None = None
_retry_after = 0.0
_bootstrap_used = False


class SessionError(ServiceError):
    def __init__(self, code="session_unavailable"):
        super().__init__(code)


@contextmanager
def _session_lock():
    if not _lock.acquire(timeout=remaining(10)):
        raise ServiceError("deadline_exceeded")
    try:
        yield
    finally:
        _lock.release()


def _client_creds() -> tuple[str, str]:
    return (
        os.environ.get("TRUTH_OAUTH_CLIENT_ID") or os.environ.get("VITE_OAUTH_CLIENT_ID") or _DEFAULT_CLIENT_ID,
        os.environ.get("TRUTH_OAUTH_CLIENT_SECRET") or os.environ.get("VITE_OAUTH_CLIENT_SECRET") or _DEFAULT_CLIENT_SECRET,
    )


def credentials_configured() -> bool:
    return bool((os.environ.get("TRUTH_USERNAME") or "").strip() and os.environ.get("TRUTH_PASSWORD"))


def session_status() -> dict:
    # Health must not wait for an in-flight remote sign-in. These immutable
    # references are a diagnostic snapshot, never an authentication decision.
    token, obtained = _access_token, _obtained_at
    age = max(0, int(time.time() - obtained)) if token and obtained is not None else None
    return {"credentials_configured": credentials_configured(), "session_cached": bool(token),
            "session_age_seconds": age, "last_error": _last_error}


def invalidate_token() -> None:
    global _access_token, _obtained_at
    with _session_lock():
        _access_token, _obtained_at = None, None


def _signin_unlocked(*, allow_bootstrap=True) -> str:
    global _access_token, _obtained_at, _last_error, _retry_after, _bootstrap_used
    if time.monotonic() < _retry_after:
        raise SessionError()
    bootstrap = (os.environ.get("TRUTH_ACCESS_TOKEN") or "").strip()
    if allow_bootstrap and bootstrap and not _bootstrap_used:
        _bootstrap_used = True
        _access_token, _obtained_at, _last_error = bootstrap, time.time(), None
        return bootstrap
    if not credentials_configured():
        _last_error = "session_unavailable"
        raise SessionError()
    cfg = get_settings()
    client_id, client_secret = _client_creds()
    data = {
        "client_id": client_id, "client_secret": client_secret, "grant_type": "password",
        "username": (os.environ.get("TRUTH_USERNAME") or "").strip(),
        "password": os.environ.get("TRUTH_PASSWORD") or "",
        "scope": os.environ.get("TRUTH_OAUTH_SCOPE", "read write follow push"),
        "redirect_uri": "urn:ietf:wg:oauth:2.0:oob",
    }
    headers = {
        "Accept": "application/json", "Content-Type": "application/x-www-form-urlencoded",
        "Origin": cfg.truth_base, "Referer": cfg.truth_base + "/login",
        "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        "Browser": "Chrome", "OS": "macOS",
    }
    try:
        status, _, raw = http_request("POST", cfg.truth_base + "/oauth/v2/token", headers=headers, data=data)
        body = json.loads(raw)
        token = body.get("access_token") if isinstance(body, dict) else None
        if status >= 300 or not isinstance(token, str) or not token:
            raise ValueError
    except Exception as exc:
        _last_error = "session_unavailable"
        _retry_after = time.monotonic() + 5
        if isinstance(exc, ServiceError) and exc.code == "deadline_exceeded":
            raise
        raise SessionError() from None
    _access_token, _obtained_at, _last_error = token, time.time(), None
    _retry_after = 0
    return token


def get_access_token(*, force_refresh=False, rejected_token: str | None = None) -> str:
    global _access_token, _obtained_at, _bootstrap_used
    with _session_lock():
        if rejected_token is not None:
            if _access_token and _access_token != rejected_token:
                return _access_token
            force_refresh = True
        if force_refresh:
            _access_token, _obtained_at = None, None
            _bootstrap_used = True
        if _access_token:
            return _access_token
        return _signin_unlocked(allow_bootstrap=not force_refresh)
