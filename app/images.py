"""Validate references for provider-side vision; never fetch images locally."""
from __future__ import annotations

import base64
import binascii
import hashlib
import ipaddress
import re
from urllib.parse import urlsplit, urlunsplit

MAX_IMAGES = 4
MAX_INLINE_BYTES = 2 * 1024 * 1024


def _image(value: str) -> tuple[str, str, int]:
    if value.startswith("data:"):
        match = re.fullmatch(r"data:(image/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)", value)
        if not match or len(match[2]) > 4 * ((MAX_INLINE_BYTES + 2) // 3):
            raise ValueError("Invalid or oversized inline image")
        try:
            data = base64.b64decode(match[2], validate=True)
        except (binascii.Error, ValueError):
            raise ValueError("Invalid inline image encoding") from None
        mime = match[1]
        valid = (
            mime == "image/png" and data.startswith(b"\x89PNG\r\n\x1a\n")
            or mime == "image/jpeg" and data.startswith(b"\xff\xd8\xff")
            or mime == "image/webp" and data.startswith(b"RIFF") and data[8:12] == b"WEBP"
        )
        if not valid or len(data) > MAX_INLINE_BYTES:
            raise ValueError("Image type or decoded size is invalid")
        normalized = f"data:{mime};base64,{base64.b64encode(data).decode()}"
        return normalized, f"{mime}:{hashlib.sha256(data).hexdigest()}", len(data)
    if len(value) > 2048 or any(c.isspace() or ord(c) < 32 for c in value) or "\\" in value:
        raise ValueError("Invalid image URL")
    try:
        parsed = urlsplit(value)
        host = (parsed.hostname or "").rstrip(".").lower()
        _ = parsed.port
        if parsed.scheme != "https" or not host or parsed.username is not None or parsed.password is not None:
            raise ValueError
        if host == "localhost" or host.endswith((".localhost", ".local", ".internal")) or "%" in host:
            raise ValueError
        try:
            address = ipaddress.ip_address(host)
        except ValueError:
            # Reject short/integer/octal-looking host forms interpreted as IPs.
            if "." not in host or re.fullmatch(r"[0-9.]+", host) or host.startswith("0x"):
                raise ValueError
        else:
            if not address.is_global:
                raise ValueError
    except ValueError:
        raise ValueError("Image URL must use public HTTPS without credentials") from None
    normalized = urlunsplit(parsed._replace(fragment=""))
    return normalized, normalized, 0


def validate_images(values: list[str]) -> list[str]:
    if len(values) > MAX_IMAGES:
        raise ValueError("At most four images are allowed")
    parsed = [_image(value) for value in values]
    if sum(size for _, _, size in parsed) > MAX_INLINE_BYTES:
        raise ValueError("Combined inline image size exceeds 2 MiB")
    return [url for url, _, _ in parsed]


def image_identities(values: list[str]) -> list[str]:
    return [_image(value)[1] for value in values]
