"""Bound request bodies and keep all JSON/exception responses secret-safe."""
from __future__ import annotations

import json
import logging
import os
import re
from urllib.parse import unquote

from starlette.responses import JSONResponse

from .errors import ServiceError

MAX_BODY_BYTES = 4 * 1024 * 1024
_SECRET_KEYS = re.compile(r"(access.?token|refresh.?token|client.?secret|password|authorization|mfa.?token|api.?key|cookie|(^|[_-])secret($|[_-])|^token$)", re.I)
log = logging.getLogger(__name__)


def public_safe(value, secrets: tuple[str, ...] | None = None):
    if secrets is None:
        secrets = tuple(v for k, v in os.environ.items() if _SECRET_KEYS.search(k) and len(v) >= 8)
    if isinstance(value, dict):
        return {public_safe(str(k), secrets): public_safe(v, secrets) for k, v in value.items() if not _SECRET_KEYS.search(str(k))}
    if isinstance(value, list):
        return [public_safe(item, secrets) for item in value]
    if isinstance(value, str):
        for secret in secrets:
            value = value.replace(secret, "[redacted]")
    return value


class PublicBoundaryMiddleware:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        try:
            raw_path = scope.get("raw_path", scope["path"].encode()).split(b"?", 1)[0]
            if raw_path.startswith(b"/posts/"):
                identifier = unquote(raw_path.split(b"/")[2].decode("ascii", errors="replace"))
                if not re.fullmatch(r"[0-9]{1,64}", identifier):
                    raise ServiceError("invalid_request")
            headers = dict(scope.get("headers", []))
            length = headers.get(b"content-length")
            if length is not None:
                try:
                    size = int(length)
                except ValueError:
                    raise ServiceError("invalid_request") from None
                if size < 0:
                    raise ServiceError("invalid_request")
                if size > MAX_BODY_BYTES:
                    raise ServiceError("body_too_large")
            chunks, size = [], 0
            while True:
                message = await receive()
                if message["type"] == "http.disconnect":
                    return
                chunk = message.get("body", b"")
                size += len(chunk)
                if size > MAX_BODY_BYTES:
                    raise ServiceError("body_too_large")
                chunks.append(chunk)
                if not message.get("more_body", False):
                    break
            body = b"".join(chunks)
            delivered = False

            async def replay():
                nonlocal delivered
                if not delivered:
                    delivered = True
                    return {"type": "http.request", "body": body, "more_body": False}
                return await receive()

            start, parts = None, []

            async def capture(message):
                nonlocal start
                if message["type"] == "http.response.start":
                    start = message
                elif message["type"] == "http.response.body":
                    parts.append(message.get("body", b""))

            await self.app(scope, replay, capture)
            if start is None:
                raise ServiceError("internal_error")
            content = b"".join(parts)
            response_headers = [(k, v) for k, v in start.get("headers", []) if k.lower() not in {
                b"authorization", b"set-cookie", b"cookie", b"content-length", b"connection", b"transfer-encoding",
            }]
            media = dict(response_headers).get(b"content-type", b"").lower()
            if "json" in media.decode("latin1") and content:
                content = json.dumps(public_safe(json.loads(content)), ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode()
            response_headers.append((b"content-length", str(len(content)).encode()))
            await send({**start, "headers": response_headers})
            await send({"type": "http.response.body", "body": content})
        except ServiceError as exc:
            await JSONResponse(exc.payload(), status_code=exc.status)(scope, receive, send)
        except Exception as exc:
            log.error("Request failed: %s", type(exc).__name__)
            error = ServiceError("internal_error")
            await JSONResponse(error.payload(), status_code=error.status)(scope, receive, send)
