"""Free-tier request limits for the explicitly configured Groq vision fallback."""
import json
import math
import re

from .errors import ServiceError


class ProviderInputError(ServiceError):
    def __init__(self):
        super().__init__("review_provider_ineligible")


def _compact_schema(value):
    # Pydantic repeats human-readable field names in title annotations. Keep
    # property names (even a property named "title") and every validation rule.
    if isinstance(value, dict):
        return {key: _compact_schema(child) for key, child in value.items()
                if not (key == "title" and isinstance(child, str))}
    if isinstance(value, list):
        return [_compact_schema(child) for child in value]
    return value


def request_body(instruction, payload, images, schema, name, tokens, cfg):
    if len(images) > cfg.max_images:
        raise ProviderInputError()
    content = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    schema = _compact_schema(schema)
    # Conservative estimate, not a tokenizer guarantee. Upstream limits remain
    # authoritative; an oversized prompt is skipped, never silently truncated.
    text_bytes = len((instruction + content + json.dumps(schema, separators=(",", ":"))).encode())
    input_tokens = math.ceil(text_bytes / 3) + 2048 * len(images) + 256
    output_tokens = min(tokens, 3584, cfg.tokens_per_minute - input_tokens)
    if output_tokens < 1024:
        raise ProviderInputError()
    image_content = [{"type": "image_url", "image_url": {
        "url": f"data:{part['inlineData']['mimeType']};base64,{part['inlineData']['data']}"}} for part in images]
    body = {"model": cfg.model, "messages": [{"role": "system", "content": instruction},
            {"role": "user", "content": [{"type": "text", "text": content}] + image_content}],
            "temperature": 0, "reasoning_effort": "none", "max_completion_tokens": output_tokens,
            "response_format": {"type": "json_schema", "json_schema": {
                "name": name, "strict": True, "schema": schema}}}
    return body, input_tokens + output_tokens


def duration(value):
    """Groq reset headers use durations such as 2m59.56s, not epoch times."""
    if not isinstance(value, str):
        return None
    try:
        number = float(value)
    except ValueError:
        parts = re.findall(r"(\d+(?:\.\d+)?)(ms|s|m|h|d)", value)
        if not parts or "".join(n + unit for n, unit in parts) != value:
            return None
        scale = {"ms": .001, "s": 1, "m": 60, "h": 3600, "d": 86400}
        number = sum(float(n) * scale[unit] for n, unit in parts)
    return max(1, min(86400, math.ceil(number))) if math.isfinite(number) and number >= 0 else None


def rate_limit(response, quota):
    try:
        error = response.json().get("error", {})
        message = str(error.get("message", "")).lower()
    except (ValueError, AttributeError, TypeError):
        message = ""
    if "request too large" in message:
        # This input is incompatible, not a reason to pause smaller items.
        raise ProviderInputError()
    daily = (response.headers.get("x-ratelimit-remaining-requests") == "0"
             or any(s in message for s in ("per day", "per_day", "(tpd)", "(rpd)")))
    retry = duration(response.headers.get("retry-after"))
    if retry is None:
        retry = duration(response.headers.get("x-ratelimit-reset-requests" if daily else "x-ratelimit-reset-tokens"))
    return quota.block(daily=daily, reset_after=retry) if retry else quota.block(daily=daily)
