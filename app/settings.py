"""Validated environment settings. Secret values are never included in repr/errors."""
from __future__ import annotations

import math
import os
from dataclasses import dataclass, field
from functools import lru_cache
from pathlib import Path
from urllib.parse import urlsplit

from dotenv import load_dotenv

from .errors import ServiceError

PROJECT_ROOT = Path(__file__).resolve().parent.parent


def load_environment(path: Path | None = None) -> None:
    if os.environ.get("PYTHON_DOTENV_DISABLED", "").lower() in {"1", "true", "yes"}:
        return
    load_dotenv(path or PROJECT_ROOT / ".env", override=False)


def _number(name: str, default: float, low: float, high: float, *, integer=False):
    try:
        value = float(os.environ.get(name, str(default)))
        if not math.isfinite(value) or not low <= value <= high:
            raise ValueError
        if integer and not value.is_integer():
            raise ValueError
        return int(value) if integer else value
    except (TypeError, ValueError):
        raise ServiceError("configuration_error") from None


def _url(value: str) -> str:
    try:
        url = urlsplit(value)
        if url.scheme != "https" or not url.hostname or url.username or url.password or url.query or url.fragment:
            raise ValueError
        _ = url.port
    except ValueError:
        raise ServiceError("configuration_error") from None
    return value.rstrip("/")


@dataclass(frozen=True)
class Settings:
    provider: str
    model: str
    api_key: str = field(repr=False)
    agent_base: str
    reasoning: str
    cache_path: Path
    agent_timeout: float
    work_budget: float
    relay_timeout: float
    retry_delay: float
    lease_seconds: float
    max_comments: int
    max_comment_chars: int
    max_post_chars: int
    harm_batch: int
    harm_chars: int
    scoring: bool
    relay_base: str
    cors_origins: tuple[str, ...]
    truth_base: str
    truth_acct: str
    truth_account_id: str
    prefer_httpx: bool
    impersonate: str
    proxy: str | None = field(repr=False)

    @property
    def configured(self) -> bool:
        return bool(self.api_key)


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    provider = (os.environ.get("AGENT_PROVIDER") or "openai").strip().lower()
    if provider == "openai":
        key = os.environ.get("AGENT_API_KEY") or os.environ.get("OPENAI_API_KEY") or ""
        default_model, default_base = "gpt-6.1-terra", "https://api.openai.com/v1"
    elif provider == "gemini":
        key = os.environ.get("GEMINI_API_KEY") or ""
        default_model, default_base = "gemini-2.5-flash-lite", "https://generativelanguage.googleapis.com/v1beta/openai"
    elif provider == "gateway":
        key = os.environ.get("AGENT_API_KEY") or os.environ.get("AI_GATEWAY_API_KEY") or ""
        default_model, default_base = "openai/gpt-6.1-terra", "https://ai-gateway.vercel.sh/v1"
    else:
        raise ServiceError("configuration_error")
    model = (os.environ.get("AGENT_MODEL") or default_model).strip()
    reasoning = (os.environ.get("AGENT_REASONING_EFFORT") or "none").strip().lower()
    if not model or len(model) > 100 or reasoning not in {"none", "low", "medium", "high", "xhigh", "max"}:
        raise ServiceError("configuration_error")
    relay = (os.environ.get("TRUTH_RELAY_BASE") or "").strip()
    cache = Path(os.environ.get("AGENT_CACHE_PATH") or "data/agent-cache.sqlite3").expanduser()
    if not cache.is_absolute():
        cache = PROJECT_ROOT / cache
    return Settings(
        provider=provider, model=model, api_key=key.strip(),
        agent_base=_url(os.environ.get("AGENT_BASE_URL") or default_base), reasoning=reasoning,
        cache_path=cache,
        agent_timeout=_number("AGENT_TIMEOUT_SEC", 12, 0.01, 45),
        work_budget=_number("REQUEST_BUDGET_SEC", 45, 0.01, 45),
        relay_timeout=50.0, retry_delay=_number("AGENT_RETRY_DELAY_SEC", 60, 1, 3600),
        lease_seconds=90.0,
        max_comments=_number("AGENT_MAX_COMMENTS", 10, 0, 40, integer=True),
        max_comment_chars=_number("AGENT_MAX_COMMENT_CHARS", 180, 1, 20000, integer=True),
        max_post_chars=_number("AGENT_MAX_POST_CHARS", 1200, 1, 20000, integer=True),
        harm_batch=_number("AGENT_HARM_BATCH", 40, 1, 40, integer=True),
        harm_chars=_number("AGENT_HARM_CHARS", 220, 1, 20000, integer=True),
        scoring=(os.environ.get("AGENT_SCORING") or "1").strip().lower() not in {"0", "false", "no", "off", "heuristic"},
        relay_base=_url(relay) if relay else "",
        cors_origins=tuple(o.strip() for o in os.environ.get("CORS_ALLOW_ORIGINS", "*").split(",") if o.strip()),
        truth_base=_url(os.environ.get("TRUTH_BASE_URL") or "https://truthsocial.com"),
        truth_acct=os.environ.get("TRUTH_ACCT") or "realDonaldTrump",
        truth_account_id=os.environ.get("TRUTH_ACCOUNT_ID") or "107780257626128497",
        prefer_httpx=os.environ.get("TRUTH_PREFER_HTTPX", "1").strip().lower() not in {"0", "false", "no"},
        impersonate=os.environ.get("TRUTH_IMPERSONATE") or "chrome131",
        proxy=os.environ.get("TRUTH_PROXY_URL") or os.environ.get("HTTPS_PROXY") or None,
    )


@dataclass(frozen=True)
class ReviewSettings:
    provider: str
    model: str
    api_key: str = field(repr=False)
    factcheck_key: str = field(repr=False)
    daily_requests: int
    requests_per_minute: int
    tokens_per_minute: int = 0
    tokens_per_day: int = 0
    max_images: int = 4


def _openai_review_config(model: str) -> ReviewSettings | None:
    key = os.environ.get("REVIEW_OPENAI_API_KEY") or os.environ.get("OPENAI_API_KEY")
    if not key and get_settings().provider == "openai":
        key = get_settings().api_key
    if not key or not key.strip():
        return None
    if model not in {"gpt-6.1-terra", "gpt-6.2-sol"}:
        raise ServiceError("configuration_error")
    return ReviewSettings("openai_fallback", model, key.strip(), os.environ.get("FACTCHECK_API_KEY", "").strip(),
                          _number("REVIEW_OPENAI_DAILY_LIMIT", 0, 0, 100, integer=True),
                          _number("REVIEW_OPENAI_RPM", 30, 1, 120, integer=True))


def get_openai_review_fallback() -> ReviewSettings | None:
    if os.environ.get("REVIEW_OPENAI_FALLBACK", "").strip() != "1":
        return None
    return _openai_review_config(os.environ.get("REVIEW_OPENAI_MODEL", "gpt-6.1-terra").strip())


def get_card_reviewer() -> ReviewSettings:
    cfg = _openai_review_config("gpt-6.2-sol")
    if cfg is None:
        raise ServiceError("agent_unconfigured")
    return cfg


def get_review_candidates(*, vision: bool = False) -> list[ReviewSettings]:
    primary = get_review_settings(vision=vision)
    candidates = [primary] if primary.api_key else []
    key = os.environ.get("REVIEW_OPENROUTER_API_KEY", "").strip()
    if vision and primary.provider == "gemini_free" and key:
        candidates.append(ReviewSettings(
            "openrouter_free", "nvidia/nemotron-3.5-super-vl:free", key, primary.factcheck_key,
            _number("REVIEW_OPENROUTER_DAILY_LIMIT", 50, 1, 50, integer=True),
            _number("REVIEW_OPENROUTER_RPM", 10, 1, 20, integer=True)))
    groq_key = os.environ.get("REVIEW_GROQ_API_KEY", "").strip()
    if (vision and primary.provider in {"gemini_free", "openrouter_free"} and groq_key
            and os.environ.get("REVIEW_GROQ_FREE_TIER", "").strip() == "1"):
        candidates.append(ReviewSettings(
            "groq_free", "qwen/qwen3.8-27b", groq_key, primary.factcheck_key,
            _number("REVIEW_GROQ_DAILY_LIMIT", 1000, 1, 1000, integer=True),
            _number("REVIEW_GROQ_RPM", 10, 1, 30, integer=True),
            tokens_per_minute=8000, tokens_per_day=200000, max_images=3))
    return candidates


def get_review_settings(*, vision: bool = False) -> ReviewSettings:
    provider = os.environ.get("REVIEW_PROVIDER", "agent").strip().lower()
    if vision and provider == "mercury":
        model = os.environ.get("REVIEW_VISION_MODEL", "gemini-3.5-flash-lite").strip()
        if model not in {"gemini-2.5-flash-lite", "gemini-3.5-flash-lite", "gemini-3.6-flash", "gemini-3.8-flash"}:
            raise ServiceError("configuration_error")
        return ReviewSettings("gemini_free", model, os.environ.get("REVIEW_GEMINI_API_KEY", "").strip(),
                              os.environ.get("FACTCHECK_API_KEY", "").strip(),
                              _number("REVIEW_VISION_DAILY_LIMIT", 250, 1, 1000, integer=True),
                              _number("REVIEW_VISION_RPM", 10, 1, 30, integer=True))
    if provider == "mercury":
        model = os.environ.get("REVIEW_MODEL", "mercury-3").strip()
        if model != "mercury-3":
            raise ServiceError("configuration_error")
        return ReviewSettings(provider, model, os.environ.get("REVIEW_MERCURY_API_KEY", "").strip(),
                              os.environ.get("FACTCHECK_API_KEY", "").strip(),
                              _number("REVIEW_DAILY_REQUEST_LIMIT", 5000, 1, 100000, integer=True),
                              _number("REVIEW_REQUESTS_PER_MINUTE", 30, 1, 120, integer=True))
    default = "nvidia/nemotron-3.5-super-vl:free" if provider == "openrouter_free" else "gemini-3.5-flash-lite"
    model = os.environ.get("REVIEW_MODEL", default).strip()
    # Pin explicit IDs; moving 'latest' aliases must not change billing/behavior.
    allowed = {"nvidia/nemotron-3.5-super-vl:free", "inclusionai/ling-3.2-flash:free", "particle-ai/particle-1:free"} if provider == "openrouter_free" else {"gemini-2.5-flash-lite", "gemini-3.5-flash-lite", "gemini-3.6-flash", "gemini-3.8-flash"}
    if provider not in {"agent", "gemini_free", "openrouter_free"} or (provider != "agent" and model not in allowed):
        raise ServiceError("configuration_error")
    if provider == "agent":
        agent = get_settings()
        return ReviewSettings("agent", agent.model, agent.api_key, os.environ.get("FACTCHECK_API_KEY", "").strip(),
                              _number("REVIEW_OPENAI_DAILY_LIMIT", 0, 0, 100, integer=True),
                              _number("REVIEW_REQUESTS_PER_MINUTE", 30, 1, 120, integer=True))
    key_name = "REVIEW_OPENROUTER_API_KEY" if provider == "openrouter_free" else "REVIEW_GEMINI_API_KEY"
    return ReviewSettings(provider, model, os.environ.get(key_name, "").strip(),
                          os.environ.get("FACTCHECK_API_KEY", "").strip(),
                          _number("REVIEW_DAILY_REQUEST_LIMIT", 50 if provider == "openrouter_free" else 250, 1, 50 if provider == "openrouter_free" else 1000, integer=True),
                          _number("REVIEW_REQUESTS_PER_MINUTE", 10, 1, 30, integer=True))
