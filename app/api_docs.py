"""Public response schemas and navigation shared by Swagger UI and ReDoc."""

from pydantic import BaseModel


DESCRIPTION = """Read a scored post from the saved archive:

```sh
curl -s 'https://truthsorta.com/editorial/feed?filter=high_harm&limit=1' | jq '.items[] | {id: .item.id, text: .item.content_text, harm: .review.harm.score}'
```

Use the returned ID in `GET /editorial/posts/{post_id}` for the full saved review and sources.
Both requests read existing reviews without starting model work.

[Interactive explorer](/docs) · [API reference](/redoc) · [OpenAPI schema](/openapi.json)
"""

TAGS = [
    {"name": "Feed and saved reviews", "description": "Browse archived findings, published replies and their sources."},
    {"name": "Posts and comments", "description": "Read the recent timeline and available threads."},
    {"name": "Rankings and statistics", "description": "Editorial rankings, archive coverage and weekly statistics."},
    {"name": "Community harm ratings", "description": "Rate harm on a reviewed post or reply as None, Low, Moderate or High. High includes the most severe harm."},
    {"name": "Legacy predictions", "description": "Historical five-level predictions, stored separately from community harm ratings."},
    {"name": "Analysis", "description": "Request scores, briefings or background review work."},
    {"name": "Service", "description": "Check service availability."},
    {"name": "Maintenance", "description": "Authenticated operator actions."},
]


class ProviderStatus(BaseModel):
    provider: str
    model: str


class ReviewStatus(ProviderStatus):
    configured: bool
    search: str
    human_factcheck_configured: bool
    paid_fallback: bool
    paid_fallback_model: str | None = None
    vision_model: str
    vision_configured: bool
    vision_services: list[ProviderStatus]
    batch_size: int
    background_processing: bool


class CacheStatus(BaseModel):
    backend: str
    retention: str
    persistent_path_configured: bool


class SessionStatus(BaseModel):
    credentials_configured: bool
    session_cached: bool
    session_age_seconds: int | None = None
    last_error: str | None = None


class HealthReport(BaseModel):
    ok: bool
    acct: str
    comments_auth_configured: bool
    agent_configured: bool
    agent_scoring: bool
    agent: ProviderStatus
    reviews: ReviewStatus
    cache: CacheStatus
    session: SessionStatus
    transport: str


HEALTH_EXAMPLE = {
    "ok": True, "acct": "realDonaldTrump", "comments_auth_configured": True,
    "agent_configured": True, "agent_scoring": True,
    "agent": {"provider": "openai", "model": "gpt-6.1-terra"},
    "reviews": {"provider": "mercury", "model": "mercury-3", "configured": True,
                "search": "independent_web", "human_factcheck_configured": False,
                "paid_fallback": False, "paid_fallback_model": None,
                "vision_model": "gemini-3.5-flash-lite", "vision_configured": False,
                "vision_services": [], "batch_size": 8, "background_processing": True},
    "cache": {"backend": "sqlite", "retention": "no_expiry", "persistent_path_configured": True},
    "session": {"credentials_configured": True, "session_cached": False,
                "session_age_seconds": None, "last_error": None},
    "transport": "httpx",
}
