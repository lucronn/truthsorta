"""HTTP/1.1 first, with bounded Cloudflare-compatible transport fallback."""
from __future__ import annotations

from typing import Any

import httpx

from .budget import remaining, work_budget
from .errors import ServiceError
from .settings import get_settings

_LAST_TRANSPORT = "unknown"


def last_transport() -> str:
    return _LAST_TRANSPORT


def _via_httpx(method, url, *, headers, params, data, timeout):
    with httpx.Client(http2=False, timeout=timeout, proxy=get_settings().proxy, follow_redirects=False) as client:
        response = client.request(method, url, headers=headers, params=params, data=data)
        return response.status_code, dict(response.headers), response.content


def _via_curl_cffi(method, url, *, headers, params, data, timeout):
    from curl_cffi import requests

    cfg = get_settings()
    options = dict(headers=headers, params=params, data=data, timeout=timeout,
                   impersonate=cfg.impersonate, allow_redirects=False)
    if cfg.proxy:
        options["proxies"] = {"http": cfg.proxy, "https": cfg.proxy}
    response = requests.request(method, url, **options)
    return response.status_code, {k.lower(): v for k, v in response.headers.items()}, response.content


def request(method: str, url: str, *, headers: dict[str, str] | None = None,
            params: dict[str, Any] | None = None, data: dict[str, str] | None = None,
            timeout: float = 12.0) -> tuple[int, dict[str, str], bytes]:
    global _LAST_TRANSPORT
    cfg = get_settings()
    transports = [("httpx", _via_httpx), ("curl_cffi", _via_curl_cffi)]
    if not cfg.prefer_httpx:
        transports.reverse()
    with work_budget():
        for name, transport in transports:
            allowance = remaining(timeout)
            try:
                status, hdrs, body = transport(method.upper(), url, headers=headers or {},
                                               params=params, data=data, timeout=allowance)
                _LAST_TRANSPORT = name
                if status == 403 and b"Just a moment" in body[:200]:
                    continue
                return status, {k.lower(): v for k, v in hdrs.items()}, body
            except ServiceError:
                raise
            except Exception:
                # Error text can contain proxy credentials or request headers.
                _LAST_TRANSPORT = name + ":failed"
        remaining(timeout)
        _LAST_TRANSPORT = "failed"
        raise ServiceError("truth_failed")
