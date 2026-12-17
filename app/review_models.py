from typing import Annotated, Literal
from urllib.parse import urlsplit

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from .images import validate_images
from .models import HarmLevelName, HarmScore, LimitedText, ReviewHarmCategory, Verdict, StatusID
from .comment_selection import RelatedComment
from .contextual_rebuttal import ContextReport, ScopeTest


class ReviewRequest(BaseModel):
    item_id: StatusID | None = None
    post_id: StatusID | None = None
    text: LimitedText
    context: str = Field(default="", max_length=4000)
    image_urls: list[str] = Field(default_factory=list, max_length=4)
    use_cache: bool = True
    regrade_only: bool = False
    item_type: Literal["post", "comment"] = "post"
    media_present: bool = False
    related_comments: list[RelatedComment] = Field(default_factory=list, max_length=6)

    @field_validator("image_urls")
    @classmethod
    def images(cls, value):
        return validate_images(value)

    @property
    def presidential_post(self) -> bool:
        return bool(self.item_id and self.item_type == "post"
                    and self.context.casefold().startswith("author: @realdonaldtrump. "))


def source_url(value: str) -> str:
    try:
        url = urlsplit(value)
        if url.scheme not in {"https", "http"} or not url.hostname or url.username is not None or url.password is not None:
            raise ValueError
        if any(c.isspace() or ord(c) < 32 for c in value) or len(value) > 2048:
            raise ValueError
        _ = url.port
    except ValueError:
        raise ValueError("Invalid source URL") from None
    return value


class Source(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    url: str
    title: str = Field(min_length=1, max_length=300)

    @field_validator("url")
    @classmethod
    def valid_url(cls, value):
        return source_url(value)


class SourcedClaim(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    claim: str = Field(min_length=1, max_length=300)
    verdict: Verdict
    explanation: str = Field(min_length=1, max_length=500)
    source_urls: list[str] = Field(max_length=5)


class RhetoricalPosture(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, str_strip_whitespace=True)
    act: Literal[
        "deny_welcome", "collective_blame", "deny_equal_justice",
        "targeted_contempt", "name_calling", "provoke_with_insults",
        "contradict_record", "distort_record", "spread_false_report",
        "reject_counsel", "claim_unchecked_power", "self_praise", "self_exaltation",
        "demean_people_in_need", "withhold_basic_needs", "presume_guilt", "judge_without_listening",
        "promote_violence", "meet_concrete_need", "offer_compassion", "show_mercy", "admit_fault",
        "give_credit", "seek_peace", "offer_condolences", "take_safety_precaution",
    ]
    evidence_from: Literal["text", "image"]
    excerpt: str = Field(min_length=1, max_length=400)
    target: str | None = Field(max_length=200)
    conduct: str = Field(min_length=1, max_length=240)
    claim_index: int | None = Field(ge=0, le=7)


Postures = Annotated[list[RhetoricalPosture], Field(max_length=3)]


class SeverityEvidence(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    kind: Literal["racist_abuse", "violent_act", "violent_call", "supporting_visual"]
    supports_call_index: int | None = Field(ge=0, le=7)


class HarmFinding(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    category: ReviewHarmCategory
    status: Literal["identified", "possible"]
    evidence_from: Literal["text", "image"]
    excerpt: str = Field(min_length=1, max_length=400)
    target: str | None = Field(max_length=200)
    explanation: str = Field(min_length=1, max_length=700)
    confidence: Literal["low", "medium", "high"]
    source_urls: list[str] = Field(max_length=5)
    claim_indices: list[Annotated[int, Field(ge=0, le=7)]] = Field(max_length=8)
    intent_evidence: str | None = Field(max_length=500)
    campaign_scope: Literal["mobilization_call", "observed_repetition", "documented_campaign"] | None
    # Omit absent evidence from signed content. The provider schema still
    # requires an explicit decision (including JSON null) on every finding.
    severity_evidence: SeverityEvidence | None = Field(exclude_if=lambda value: value is None)

    @model_validator(mode="before")
    @classmethod
    def historical_finding(cls, value):
        if isinstance(value, dict) and "severity_evidence" not in value:
            return {**value, "severity_evidence": None}
        return value


class DetailedHarm(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    score: int = Field(ge=0, le=100)
    level: HarmLevelName
    categories: list[ReviewHarmCategory] = Field(max_length=8)
    rationale: str = Field(min_length=1, max_length=1000)
    findings: list[HarmFinding] = Field(max_length=8)
    limitations: list[Annotated[str, Field(min_length=1, max_length=300)]] = Field(max_length=4)
    images_assessed: bool

    @model_validator(mode="after")
    def supported_severity(self):
        expected = next(name for threshold, name in [(70,"critical"),(45,"high"),(25,"medium"),(10,"low"),(0,"none")] if self.score >= threshold)
        if self.level != expected:
            raise ValueError("Inconsistent contextual severity")
        identified = {f.category for f in self.findings if f.status == "identified"}
        if not set(self.categories).issubset(identified):
            raise ValueError("Categories require identified findings")
        if self.score and not (identified - {"misinformation", "disinformation"}):
            raise ValueError("Content harm requires evidence beyond factuality alone")
        return self


class ReviewContent(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    summary: str = Field(min_length=1, max_length=500)
    verdict: Verdict
    explanation: str = Field(min_length=1, max_length=600)
    claims: list[SourcedClaim] = Field(max_length=8)
    sources: list[Source] = Field(max_length=12)
    content_harm: DetailedHarm

    @field_validator("summary", "explanation")
    @classmethod
    def nonblank(cls, value):
        if not value.strip():
            raise ValueError("Blank explanation")
        return value

    @model_validator(mode="after")
    def cited_claims(self):
        urls = {source.url for source in self.sources}
        if any(url not in urls for claim in self.claims for url in claim.source_urls):
            raise ValueError("Missing claim source")
        factual = {"supported", "disputed", "mixed"}
        if any(claim.verdict in factual and not claim.source_urls for claim in self.claims):
            raise ValueError("Factual verdict requires evidence")
        if self.verdict in factual and not any(claim.verdict in factual and claim.source_urls for claim in self.claims):
            raise ValueError("Overall factual verdict requires a sourced claim")
        for finding in self.content_harm.findings:
            if any(url not in urls for url in finding.source_urls):
                raise ValueError("Missing finding source")
            if any(i >= len(self.claims) for i in finding.claim_indices):
                raise ValueError("Missing finding claim")
            if finding.status != "identified":
                continue
            if finding.category in {"coded_hate", "dog_whistle", "disinformation"} and not finding.source_urls:
                raise ValueError("Contextual interpretation requires sourced evidence")
            if finding.category in {"misinformation", "disinformation"} and not any(
                self.claims[i].verdict in {"disputed", "mixed"} for i in finding.claim_indices
            ):
                raise ValueError("Information harm requires a disputed or mixed cited claim")
            if finding.category == "disinformation" and not (finding.intent_evidence or "").strip():
                raise ValueError("Disinformation requires evidence of deception")
            if finding.category == "harassment_campaign":
                if not finding.campaign_scope:
                    raise ValueError("Campaign finding requires scope")
                if finding.campaign_scope == "documented_campaign" and not finding.source_urls:
                    raise ValueError("Documented coordination requires sources")
        return self


class EvidenceQuote(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    claim_index: int = Field(ge=0, le=7)
    source_url: str
    quote: str = Field(min_length=10, max_length=350)


class EvidenceAudit(BaseModel):
    url: str
    retrieved_at: str
    content_sha256: str
    kind: Literal["page", "human_fact_check"]


class ClaimResearch(BaseModel):
    claim_index: int = Field(ge=0, le=7)
    query: str = Field(min_length=3, max_length=200)
    status: Literal["concluded", "inconclusive", "incomplete"]
    sources_reviewed: int = Field(ge=0, le=12)
    scope: ScopeTest | None = None
    rebuttal: ContextReport | None = None


class ReviewFallback(BaseModel):
    provider: Literal["openai"]
    model: str
    mode: Literal["full_review", "claim_research"]
    checked_at: str
    resolved_claim_indices: list[int] = Field(default_factory=list, max_length=8)


class ScreenshotTranscript(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    image_index: int = Field(ge=0, le=3)
    speaker: str | None = Field(max_length=120)
    text: str = Field(min_length=1, max_length=1800)
    uncertain: bool

    @field_validator("text")
    @classmethod
    def readable_text(cls, value):
        if not value.strip():
            raise ValueError("Blank screenshot transcript")
        return value.strip()

    @model_validator(mode="after")
    def record_uncertainty(self):
        if self.speaker is not None:
            self.speaker = self.speaker.strip() or None
        self.uncertain = self.uncertain or "[unclear]" in self.text.casefold()
        return self


ScreenshotTranscripts = Annotated[list[ScreenshotTranscript], Field(max_length=8)]


class FinalCardReview(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    model: Literal["gpt-6.2-sol"]
    service_tier: Literal["fast"]
    policy: str
    item_id: StatusID | None = None
    checked_at: str
    outcome: Literal["approved", "revised"]
    changed_fields: list[str]
    subject_hash: str
    draft_hash: str
    result_hash: str


class VisualReviewContent(ReviewContent):
    screenshot_transcripts: ScreenshotTranscripts


class FactReview(ReviewContent):
    verdict: Literal[Verdict, "no_verifiable_claim"]
    # Only set on a graded copy. Legacy source signatures omit the empty field.
    context_claim_indices: list[Annotated[int, Field(ge=0, le=7)]] = Field(
        default_factory=list, max_length=8, exclude_if=lambda indices: not indices)
    model: str
    checked_at: str
    cached: bool = False
    verification_method: Literal["web_sources", "no_external_evidence"]
    sources_checked: bool
    images_included: int = Field(ge=0, le=4)
    latency_ms: int = Field(ge=0)
    provider: str | None = None
    fact_check_status: Literal["checked", "no_verifiable_claim", "insufficient_evidence"] | None = None
    # Up to four independently cited contextual findings for each of eight assertions.
    sources: list[Source] = Field(max_length=44)
    evidence_quotes: list[EvidenceQuote] = Field(default_factory=list, max_length=72)
    evidence_audit: list[EvidenceAudit] = Field(default_factory=list, max_length=44)
    claim_research: list[ClaimResearch] = Field(default_factory=list, max_length=8)
    scope_tests: list[ScopeTest] = Field(default_factory=list, max_length=8)
    review_fallback: ReviewFallback | None = None
    final_review: FinalCardReview | None = None
    screenshot_transcripts: ScreenshotTranscripts = Field(default_factory=list)
    # None identifies a saved review made before postures were assessed.
    rhetorical_postures: Postures | None = None

    @model_validator(mode="after")
    def contextual_citations(self):
        for note in self.claim_research:
            if note.rebuttal is None:
                continue
            if note.scope is None or note.scope.claim_index != note.claim_index or not note.scope.missing or note.claim_index >= len(self.claims):
                raise ValueError("A contextual correction requires the corresponding scope test")
            claim = self.claims[note.claim_index]
            report = note.rebuttal
            disputed = bool(report.counter_context)
            if (claim.verdict != ("disputed" if disputed else "unverifiable")
                    or note.status != ("concluded" if disputed else "inconclusive")
                    or note.sources_reviewed != report.sources_reviewed
                    or set(claim.source_urls) != {point.source_url for point in report.points}):
                raise ValueError("The passage verdict must match its cited contextual findings")
            quotes = {(q.source_url, q.quote) for q in self.evidence_quotes if q.claim_index == note.claim_index}
            audits = {(a.url, a.content_sha256) for a in self.evidence_audit if a.kind == "page"}
            if any((p.source_url, p.quote) not in quotes or (p.source_url, p.content_sha256) not in audits for p in report.points):
                raise ValueError("Contextual evidence must link to a saved source passage")
        return self

    def material_claims(self):
        return ((i, claim) for i, claim in enumerate(self.claims) if i not in self.context_claim_indices)

    def pending_research(self) -> dict[int, str]:
        inconclusive = {note.claim_index for note in self.claim_research if note.status == "inconclusive"}
        return {i: claim.claim for i, claim in self.material_claims()
                if claim.verdict == "unverifiable" and i not in inconclusive}


class SpeakerContext(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    role: Literal["us_president", "ordinary_or_unknown"] = "ordinary_or_unknown"
    basis: str = "No qualifying author/date attribution supplied."
    role_source: str | None = None
    potential_reach: str = "Unknown; actual audience was not measured."
    uplift: float = Field(default=0.0, ge=0, le=0.5)
    editorial_lie_indices: list[Annotated[int, Field(ge=0, le=7)]] = Field(default_factory=list, max_length=8)


class FactualityFactors(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    verdict_points: int
    materiality: Literal["incidental", "ordinary", "public"]
    stakes_points: int
    evidence_points: int
    linked_harm_points: int


class ClaimRisk(BaseModel):
    """Per-assertion editorial rating, before the duplicate and decay rules."""
    model_config = ConfigDict(extra="forbid", strict=True)
    claim_index: int = Field(ge=0, le=7)
    points: int = Field(ge=1, le=30)
    editorial_label: Literal["lie", "unsupported"]


class ClaimContribution(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    claim_index: int = Field(ge=0, le=7)
    verdict: Literal["disputed", "mixed", "unverifiable"]
    base_points: int = Field(ge=0, le=30)
    weight: float = Field(gt=0, le=1)
    weighted_points: float = Field(gt=0, le=30)
    factors: FactualityFactors | None = None


class HarmComposition(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    policy_version: str
    status: Literal["complete", "unavailable"]
    content_score: int = Field(ge=0, le=100)
    factuality_risk: int = Field(ge=0, le=60)
    factuality_adjustment: int = Field(ge=0, le=60)
    authority_risk: int = Field(default=0, ge=0, le=80)
    authority_adjustment: int = Field(default=0, ge=0, le=80)
    speaker: SpeakerContext = Field(default_factory=SpeakerContext)
    contributions: list[ClaimContribution] = Field(default_factory=list, max_length=8)
    claim_risks: list[ClaimRisk] = Field(default_factory=list, max_length=8)
    uncertain_claim_indices: list[Annotated[int, Field(ge=0, le=7)]] = Field(default_factory=list, max_length=8)
    evidence_status: Literal["complete", "gaps", "unavailable"] = "complete"
    evidence_note: str = ""
    severity_ceiling: int = Field(default=100, ge=0, le=100)
    severity_basis: Literal["standard", "critical", "visually_reinforced"] | None = None
    ceiling_applied: bool = False
    graded_at: str | None = None
    combined_score: int = Field(ge=0, le=100)
    basis: Literal["disputed", "mixed", "unverifiable", "no_adjustment", "unavailable"]
    claim_indices: list[Annotated[int, Field(ge=0, le=7)]] = Field(default_factory=list, max_length=8)
    explanation: str
    cached: bool = False

    @model_validator(mode="after")
    def consistent_scores(self):
        if self.severity_ceiling < self.content_score:
            raise ValueError("Ceiling cannot reduce the content score")
        if self.severity_basis:
            ceiling = {"standard": 79, "critical": 99, "visually_reinforced": 100}[self.severity_basis]
            if self.severity_ceiling != ceiling or self.combined_score > ceiling:
                raise ValueError("Score exceeds the supported severity band")
            if (self.combined_score == 100) != (self.severity_basis == "visually_reinforced"):
                raise ValueError("Maximum harm requires a visually reinforced call to violence")
        elif self.combined_score != min(self.severity_ceiling, self.content_score + self.factuality_risk + self.authority_risk):
            raise ValueError("Inconsistent combined harm")
        if self.factuality_adjustment + self.authority_adjustment != self.combined_score - self.content_score:
            raise ValueError("Inconsistent factuality adjustment")
        if self.factuality_adjustment > self.factuality_risk or self.authority_adjustment > self.authority_risk:
            raise ValueError("Applied contribution exceeds requested risk")
        if self.status == "unavailable" and (self.factuality_risk or self.authority_risk or self.claim_indices or self.basis != "unavailable"):
            raise ValueError("Unavailable evidence cannot add risk")
        return self


class ComposedHarm(BaseModel):
    harm: HarmScore
    composition: HarmComposition


class ScriptureReference(BaseModel):
    reference: str
    url: str
    teaching: str


class ChristianObservation(BaseModel):
    trait: Literal["compassion", "humility", "mercy", "care_for_vulnerable", "truthful_speech"]
    behavior: str
    direction: Literal["supports", "clashes"]
    excerpt: str = Field(min_length=1, max_length=500)
    source: Literal["text", "image", "reviewed_claim"]
    scripture: ScriptureReference
    application: str
    fact_source_url: str | None = None
    conduct: str | None = None
    primary: bool = False


class ChristianAlignment(BaseModel):
    verdict: Literal["aligns", "in_tension", "mixed", "unclear"]
    signals: list[ChristianObservation] = Field(max_length=12)
    rubric_version: str
    evidence_note: str | None = None


class ItemReview(BaseModel):
    has_post_claim: bool | None = None
    has_scored_evidence: bool | None = None
    highlight_recheck_required: bool = False
    christlike: ChristianAlignment | None = None
    harm: HarmScore | None = None
    content_harm: HarmScore | None = None
    harm_composition: HarmComposition | None = None
    fact_check: FactReview | None = None
    error_code: str | None = None
    retry_after_seconds: int | None = None
    fact_check_status: Literal["checked", "no_verifiable_claim", "insufficient_evidence"] | None = None
    harm_scope: Literal["text", "text_and_images"]
    disposition: Literal["show", "hide", "skipped", "unavailable"] = "unavailable"
    disposition_reason: str = "Review is incomplete."
    rubric_version: str = "contextual-harm-v2"

    @property
    def publishable(self) -> bool:
        fact = self.fact_check
        if not self.harm or not fact or self.error_code:
            return False
        if not fact.claims:
            return fact.fact_check_status != "insufficient_evidence"
        graded = {r.claim_index for r in self.harm_composition.claim_risks} if self.harm_composition else set()
        return fact.pending_research().keys() <= graded
