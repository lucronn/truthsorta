from __future__ import annotations

from enum import IntEnum
from typing import Annotated, Any, Literal

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, field_validator, model_validator

from .images import validate_images
from .text import clean_text


class HarmLevel(IntEnum):
    """Ordinal severity for sorting / ranking (higher = worse)."""

    NONE = 0
    LOW = 1
    MEDIUM = 2
    HIGH = 3
    CRITICAL = 4


HarmLevelName = Literal["none", "low", "medium", "high", "critical"]
HARM_ORDINAL = {name: i for i, name in enumerate(("none", "low", "medium", "high", "critical"))}
HarmCategory = Literal["direct_violence", "incitement", "hate_slur", "doxxing", "self_harm", "credible_threat_language", "harassment", "extreme_hostility"]
ReviewHarmCategory = Literal[HarmCategory, "coded_hate", "dog_whistle", "dehumanization", "scapegoating", "exclusionary_rhetoric", "conspiratorial_targeting", "harassment_campaign", "misinformation", "disinformation"]
LimitedText = Annotated[str, Field(max_length=20_000)]
StatusID = Annotated[str, Field(pattern=r"^[0-9]{1,64}$")]
Verdict = Literal["supported", "disputed", "unverifiable", "opinion", "satire", "mixed"]


class ScoreRequest(BaseModel):
    model_config = ConfigDict(json_schema_extra={"examples": [{"text": "A public comment"}]})
    text: LimitedText


class ScoreBatchRequest(BaseModel):
    model_config = ConfigDict(json_schema_extra={"examples": [{"texts": ["A public comment", "Another comment"]}]})
    texts: list[LimitedText] = Field(max_length=500)


class AnalyzeTextRequest(BaseModel):
    model_config = ConfigDict(json_schema_extra={"examples": [{
        "post_text": "Describe the visible content and assess its claims.",
        "comments": [], "image_urls": ["https://example.com/public-image.png"],
        "use_cache": True,
    }]})
    post_text: LimitedText
    comments: list[LimitedText] = Field(default_factory=list, max_length=40)
    post_meta: str = Field(default="", max_length=500)
    image_urls: list[str] = Field(default_factory=list, max_length=4, description="HTTPS images or base64 PNG/JPEG/WebP data URLs; 2 MiB combined decoded inline size")
    use_cache: bool = True

    @field_validator("image_urls")
    @classmethod
    def valid_images(cls, values):
        return validate_images(values)


class ClaimCheck(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    claim: str = Field(min_length=1, max_length=240)
    verdict: Verdict
    confidence: float = Field(ge=0, le=1, allow_inf_nan=False)
    rationale: str = Field(max_length=80)


class BriefContent(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    summary: str = Field(min_length=1, max_length=600)
    key_points: list[Annotated[str, Field(max_length=120)]] = Field(max_length=4)
    overall_factuality: Verdict
    claims: list[ClaimCheck] = Field(max_length=4)
    comment_themes: list[Annotated[str, Field(max_length=80)]] = Field(max_length=4)

    @field_validator("summary")
    @classmethod
    def nonempty_summary(cls, value):
        if not value.strip():
            raise ValueError("Summary must not be blank")
        return value


class InputCoverage(BaseModel):
    comments_available: int = Field(default=0, ge=0)
    comments_included: int = Field(default=0, ge=0)
    comments_truncated: int = Field(default=0, ge=0)
    comments_complete: bool = True
    comments_error_code: str | None = None
    comments_stop_reason: str | None = None
    post_truncated: bool = False
    metadata_truncated: bool = False
    images_available: int = Field(default=0, ge=0)
    images_included: int = Field(default=0, ge=0)
    images_omitted: int = Field(default=0, ge=0)
    images_enabled: bool = True
    attachments_available: int = Field(default=0, ge=0)
    attachments_omitted: int = Field(default=0, ge=0)


class ThreadBrief(BriefContent):
    model: str | None = None
    latency_ms: int | None = Field(default=None, ge=0)
    cached: bool = False
    input_coverage: InputCoverage = Field(default_factory=InputCoverage)
    verification_method: Literal["model_only"] = "model_only"
    externally_verified: Literal[False] = False


class AgentHarmItem(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    i: int = Field(ge=0)
    level: HarmLevelName
    score: int = Field(ge=0, le=100)
    categories: list[HarmCategory] = Field(max_length=3)
    rationale: str = Field(min_length=1, max_length=120)

    @field_validator("rationale")
    @classmethod
    def nonempty_rationale(cls, value):
        if not value.strip():
            raise ValueError("Rationale must not be blank")
        return value


class AgentHarmBatch(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    items: list[AgentHarmItem]


class AccountBrief(BaseModel):
    id: str | None = None
    username: str | None = None
    acct: str | None = None
    display_name: str | None = None
    url: str | None = None
    verified: bool | None = None
    avatar: str | None = None
    header: str | None = None


class HarmScore(BaseModel):
    level: HarmLevelName
    score: int = Field(ge=0, le=100, strict=True, description="0–100 numeric severity")
    ordinal: int = Field(ge=0, le=4, strict=True, description="0–4 for sorting; matches HarmLevel")
    categories: list[ReviewHarmCategory] = Field(default_factory=list)
    matched_signals: list[str] = Field(default_factory=list)
    rationale: str
    engine: Literal["agent", "heuristic"] = Field(
        default="heuristic",
        description="Scoring backend used for this result",
    )
    model: str | None = None
    cached: bool = False
    fallback_reason: str | None = None

    @model_validator(mode="after")
    def consistent_level(self):
        if self.ordinal != HARM_ORDINAL[self.level]:
            raise ValueError("Ordinal must match level")
        return self


class ScoreBatchItem(BaseModel):
    input_index: int = Field(ge=0)
    text: str
    harm: HarmScore


class ScoreBatchResponse(BaseModel):
    count: int = Field(ge=0)
    engine: Literal["agent", "heuristic", "mixed"] = Field(description="Actual item engines; mixed when both appear, heuristic for an empty batch")
    items: list[ScoreBatchItem]


class CommentCoverage(BaseModel):
    complete: bool = True
    pages_fetched: int = Field(default=0, ge=0)
    stop_reason: Literal["complete", "max_pages", "comment_limit", "repeated_cursor", "upstream_error", "auth_required", "budget_exhausted", "not_requested", "invalid_rows"] = "complete"
    error_code: str | None = None


class MediaItem(BaseModel):
    id: str | None = None
    type: str | None = None
    url: str | None = None
    preview_url: str | None = None
    description: str | None = None



class CommentItem(BaseModel):
    id: str
    created_at: str | None = None
    in_reply_to_id: str | None = None
    visibility: str | None = None
    language: str | None = None
    url: str | None = None
    content_html: str
    content_text: Annotated[str, AfterValidator(clean_text)]
    account: AccountBrief
    favourites_count: int | None = None
    reblogs_count: int | None = None
    replies_count: int | None = None
    raw: dict[str, Any] | None = Field(
        default=None,
        description="Original Truth Social status object when include_raw=true",
    )
    harm: HarmScore
    media_attachments: list[MediaItem] = Field(default_factory=list)




class PostItem(BaseModel):
    id: str
    created_at: str | None = None
    url: str | None = None
    visibility: str | None = None
    language: str | None = None
    content_html: str
    content_text: Annotated[str, AfterValidator(clean_text)]
    media_attachments: list[MediaItem] = Field(default_factory=list)
    replies_count: int | None = None
    reblogs_count: int | None = None
    favourites_count: int | None = None
    account: AccountBrief
    raw: dict[str, Any] | None = None


class PostWithComments(BaseModel):
    post: PostItem
    comments: list[CommentItem]
    comments_total: int
    comments_fetched: int
    comments_returned: int = 0
    comments_coverage: CommentCoverage = Field(default_factory=CommentCoverage)
    comments_auth_required: bool = False
    comments_error: str | None = None
    harm_summary: dict[str, int] = Field(
        default_factory=dict,
        description="Counts of comments by harm level name",
    )


class RankedCommentsResponse(BaseModel):
    post_id: str
    comments: list[CommentItem]
    comments_total: int
    comments_fetched: int
    comments_returned: int = 0
    comments_coverage: CommentCoverage = Field(default_factory=CommentCoverage)
    comments_auth_required: bool = False
    comments_error: str | None = None
    sort: Literal["harm_desc", "harm_asc", "newest", "oldest"] = "harm_desc"


class FeedPage(BaseModel):
    posts: list[PostItem]
    next_cursor: str | None = None
    account: str = "realDonaldTrump"
    stale: bool = False
