import gzip
import json
from concurrent.futures import ThreadPoolExecutor

import httpx
import pytest

from app import free_review, review
from app.cache import ResultCache
from app.errors import ServiceError
from app.evidence import EvidenceBundle, EvidenceDocument
from app.review_models import ReviewRequest, FactReview
from app.review_quota import ReviewQuota, QuotaError
from app.review_registry import input_key
from app.settings import get_settings, get_review_settings
from test_reader import fact_content, detailed_harm, direct_scopes, SOURCE

QUOTE = "Apollo 11 landed on the Moon on July 20, 1969."


@pytest.fixture
def free_provider(monkeypatch):
    monkeypatch.setenv("REVIEW_PROVIDER", "gemini_free")
    monkeypatch.setenv("REVIEW_GEMINI_API_KEY", "free-offline-key")
    calls, searches = [], []
    plan = {"claims": ["Apollo 11 landed in 1969."], "queries": ["Apollo 11 landing date NASA"],
            "no_verifiable_claim": False, "needs_context": False, "coverage_note": ""}
    result = fact_content(evidence_quotes=[{"claim_index": 0, "source_url": SOURCE, "quote": QUOTE}])
    def handle(request):
        payload = json.loads(request.content)
        calls.append(payload)
        properties = payload["generationConfig"]["responseJsonSchema"]["properties"]
        data = {"scope_tests":direct_scopes(plan["claims"]), **plan, **({"screenshot_transcripts": plan.get("screenshot_transcripts", [])}
                         if "screenshot_transcripts" in properties else {})} if "queries" in properties else {
            **{k: v for k, v in result.items() if k not in {"claims", "sources", "evidence_quotes"}},
            "content_harm": {k: v for k, v in result["content_harm"].items() if k not in {"level", "categories"}},
            "claims": [{"claim_index": i, "verdict": claim["verdict"], "explanation": claim["explanation"],
                        "evidence_basis": claim.get("evidence_basis", "direct_support"),
                        "evidence_ids": ["S1P1" if q["quote"] == QUOTE and q["source_url"] == SOURCE else "UNSEEN"
                                         for q in result["evidence_quotes"] if q["claim_index"] == i]}
                       for i, claim in enumerate(result["claims"])]}
        return httpx.Response(200, json={"candidates": [{"finishReason": "STOP", "content": {"parts": [{"text": json.dumps(data)}]}}]})
    monkeypatch.setattr(free_review, "_http_client", lambda **kwargs: httpx.Client(transport=httpx.MockTransport(handle), **kwargs))
    def retrieve(queries):
        searches.append(queries)
        return EvidenceBundle(documents=[EvidenceDocument(url=SOURCE, title="NASA", text=QUOTE,
                                  retrieved_at="2026-11-26T00:00:00+00:00")])
    monkeypatch.setattr(free_review, "retrieve", retrieve)
    return calls, searches, result, plan


def test_independent_grounding_no_paid_fallback_and_cache(free_provider, monkeypatch):
    calls, searches, _, _ = free_provider
    first = review.review_item(ReviewRequest(text="Apollo 11 landed in 1969."))
    assert first.error_code is None
    assert first.fact_check.provider == "gemini_free" and first.fact_check.sources_checked
    assert first.fact_check.evidence_quotes[0].quote == QUOTE
    assert first.fact_check.evidence_audit[0].content_sha256
    assert len(calls) == 2 and len(searches) == 1
    assert searches == [["Apollo 11 landed in 1969", "Apollo 11 landing date NASA"]]
    assert all("tools" not in call for call in calls)
    assert "loaded questions" in calls[0]["systemInstruction"]["parts"][0]["text"]
    instructions = calls[1]["systemInstruction"]["parts"][0]["text"]
    assert "stochastic terrorism" in instructions
    assert "Test the takeaway" in instructions
    monkeypatch.setenv("REVIEW_MODEL", "gemini-3.8-flash")
    monkeypatch.delenv("REVIEW_GEMINI_API_KEY")
    second = review.review_item(ReviewRequest(text="Apollo 11 landed in 1969."))
    assert second.fact_check.cached and second.fact_check.model == first.fact_check.model
    assert len(calls) == 2 and len(searches) == 1


def test_quote_matching_normalizes_typography_without_fuzzy_word_matching():
    assert free_review._normalized('Edwin “Buzz” Aldrin\nlanded.') == free_review._normalized('Edwin ”Buzz” Aldrin landed.')
    assert free_review._normalized('It did not happen.') != free_review._normalized('It did happen.')


@pytest.mark.parametrize("invalid", ["quote", "url", "missing_quote", "dropped_claim", "unseen_image"])
def test_fabricated_evidence_not_committed(free_provider, invalid):
    _, _, data, plan = free_provider
    if invalid == "quote":
        data["evidence_quotes"][0]["quote"] = "Something NASA did not actually say."
    elif invalid == "url":
        data["evidence_quotes"][0]["source_url"] = "https://invented.example/source"
    elif invalid == "missing_quote":
        data["evidence_quotes"] = []
    elif invalid == "dropped_claim":
        plan["claims"].append("A second factual claim.")
    elif invalid == "unseen_image":
        data["content_harm"]["images_assessed"] = True
    body = ReviewRequest(text="claim")
    result = review.review_item(body)
    assert result.error_code == "agent_invalid_response" and result.fact_check is None
    assert not ResultCache(get_settings().cache_path).read_many([input_key(body)], FactReview, "sourced-review")


def test_search_failure_keeps_content_score_and_unverified_claims(free_provider, monkeypatch):
    calls, searches, data, _ = free_provider
    original = free_review.retrieve
    def fail(_):
        raise ServiceError("evidence_unavailable")
    monkeypatch.setattr(free_review, "retrieve", fail)
    data["claims"][0].update(verdict="unverifiable", evidence_basis="no_evidence")
    data["evidence_quotes"] = []
    data["verdict"] = "unverifiable"
    data["content_harm"] = detailed_harm("claim", score=40)
    body = ReviewRequest(text="claim")
    result = review.review_item(body)
    assert result.error_code is None and result.content_harm.score == 40 and result.harm.score == 45
    assert result.fact_check.verdict == "unverifiable" and not result.fact_check.sources_checked
    assert result.harm_composition.factuality_risk == 5
    assert result.harm_composition.claim_risks[0].editorial_label == "unsupported"
    assert any("unavailable" in note for note in result.fact_check.content_harm.limitations)
    assert len(calls) == 2
    assert review.review_item(body).fact_check.cached and len(calls) == 2
    monkeypatch.setattr(free_review, "retrieve", original)
    data["claims"][0].update(verdict="supported", evidence_basis="direct_support")
    data["evidence_quotes"] = [{"claim_index": 0, "source_url": SOURCE, "quote": QUOTE}]
    assert review.review_item(body.model_copy(update={"use_cache": False})).fact_check.sources_checked
    assert len(calls) == 3 and len(searches) == 1


def test_routine_filter_is_cached_and_not_applied_to_allegations(free_provider):
    calls, searches, _, _ = free_provider
    body = ReviewRequest(text="thank you sir", item_type="comment")
    result = review.review_item(body)
    assert result.disposition == "skipped" and result.harm is None
    assert result.fact_check_status == "no_verifiable_claim"
    assert ResultCache(get_settings().cache_path).read_many([input_key(body)], FactReview, "sourced-review")
    assert review.review_item(body).disposition == "skipped" and not calls and not searches
    assert free_review.routine_review(ReviewRequest(text="Thank you sir for proving they stole the election")) is None
    assert free_review.routine_review(ReviewRequest(text="MAGA", media_present=True)) is None


def test_images_in_both_stages_and_screenshot_transcript_is_cached(free_provider, monkeypatch):
    calls, _, data, plan = free_provider
    data["content_harm"]["images_assessed"] = True
    plan["screenshot_transcripts"] = [
        {"image_index": 0, "speaker": "@fixture_author", "text": "Apollo 11 landed in 1969.\n[unclear]", "uncertain": False},
        {"image_index": 3, "speaker": None, "text": "The wrong attachment.", "uncertain": False},
    ]
    monkeypatch.setattr(free_review, "image_parts", lambda body: [{"inlineData": {"mimeType": "image/png", "data": "fixture"}}])
    request = ReviewRequest(text="claim", image_urls=["https://cdn.example.com/photo.png"])
    result = review.review_item(request)
    assert result.fact_check.images_included == 1 and result.harm_scope == "text_and_images"
    assert all(call["contents"][0]["parts"][1]["inlineData"]["data"] == "fixture" for call in calls)
    transcript, = result.fact_check.screenshot_transcripts
    assert transcript.speaker == "@fixture_author" and transcript.uncertain
    assert transcript.text == "Apollo 11 landed in 1969.\n[unclear]"
    assert "screenshot_transcripts" not in calls[1]["contents"][0]["parts"][0]["text"]
    cached = review.review_item(request)
    assert cached.fact_check.cached and cached.fact_check.screenshot_transcripts == [transcript]
    assert len(calls) == 2


def test_quota_shared_concurrency_and_no_paid_calls(free_provider, monkeypatch):
    monkeypatch.setenv("REVIEW_DAILY_REQUEST_LIMIT", "1")
    def attempt(_):
        try:
            ReviewQuota().reserve()
            return "reserved"
        except QuotaError as exc:
            return exc.code
    with ThreadPoolExecutor(max_workers=5) as pool:
        results = list(pool.map(attempt, range(5)))
    assert results.count("reserved") == 1 and results.count("review_quota_exhausted") == 4
    result = review.review_item(ReviewRequest(text="claim"))
    assert result.error_code == "review_quota_exhausted"
    assert result.retry_after_seconds > 0 and not free_provider[0]


def test_provider_429_installs_global_cooldown(free_provider, monkeypatch):
    calls = []
    def limited(request):
        calls.append(request)
        return httpx.Response(429, json={"error": {"details": [{"violations": [{"quotaId": "GenerateRequestsPerDayFreeTier"}]}]}})
    monkeypatch.setattr(free_review, "_http_client", lambda **kw: httpx.Client(transport=httpx.MockTransport(limited), **kw))
    first = review.review_item(ReviewRequest(text="claim A"))
    second = review.review_item(ReviewRequest(text="claim B"))
    assert first.error_code == second.error_code == "review_quota_exhausted"
    assert len(calls) == 1


def test_short_provider_error_cannot_downgrade_daily_cooldown(free_provider):
    quota = ReviewQuota()
    daily = quota.block(daily=True)
    later = quota.block(1)
    assert later.code == "review_quota_exhausted" and later.retry_after >= daily.retry_after - 1


def test_config_does_not_accept_paid_provider_or_moving_model(monkeypatch):
    monkeypatch.setenv("REVIEW_PROVIDER", "gemini_free")
    monkeypatch.setenv("REVIEW_MODEL", "gemini-latest")
    with pytest.raises(ServiceError):
        get_review_settings()


def test_switching_back_to_legacy_agent_ignores_dormant_free_model(monkeypatch):
    monkeypatch.setenv("REVIEW_PROVIDER", "agent")
    monkeypatch.setenv("REVIEW_MODEL", "nvidia/nemotron-3.5-super-vl:free")
    assert get_review_settings().model == get_settings().model


def test_openrouter_enforces_zero_price_and_strict_schema(monkeypatch):
    monkeypatch.setenv("REVIEW_PROVIDER", "openrouter_free")
    monkeypatch.setenv("REVIEW_OPENROUTER_API_KEY", "offline-router-key")
    calls = []
    plan = {"claims": [], "queries": [], "no_verifiable_claim": True, "needs_context": False, "coverage_note": ""}
    def handle(request):
        calls.append(request)
        return httpx.Response(200, json={"choices": [{"finish_reason": "stop", "message": {"content": json.dumps(plan)}}]})
    monkeypatch.setattr(free_review, "_http_client", lambda **kw: httpx.Client(transport=httpx.MockTransport(handle), **kw))
    result = free_review._generate("instructions", {"text": "hello"}, [], free_review.ReviewPlan, cap=5, tokens=1000)
    payload = json.loads(calls[0].content)
    assert result.no_verifiable_claim
    assert payload["model"].endswith(":free")
    assert payload["provider"]["max_price"] == {"prompt": 0, "completion": 0, "request": 0, "image": 0}
    assert payload["response_format"]["json_schema"]["strict"] and payload["provider"]["require_parameters"]
    monkeypatch.setenv("REVIEW_MODEL", "nvidia/nemotron-3.5-super-vl")
    with pytest.raises(ServiceError):
        get_review_settings()


def test_keepalive_does_not_extend_model_deadline(free_provider, monkeypatch):
    now = [0]
    monkeypatch.setattr(free_review.time, "monotonic", lambda: now[0])
    class SlowStream(httpx.SyncByteStream):
        def __iter__(self):
            now[0] = 10
            yield b"\n"
    monkeypatch.setattr(free_review, "_http_client", lambda **kw: httpx.Client(transport=httpx.MockTransport(
        lambda r: httpx.Response(200, stream=SlowStream())), **kw))
    with pytest.raises(ServiceError) as exc:
        free_review._generate("instructions", {}, [], free_review.ReviewPlan, cap=1, tokens=100)
    assert exc.value.code == "agent_timeout"


def test_compressed_provider_response_is_decoded_once(free_provider, monkeypatch):
    plan = {"claims": [], "queries": [], "no_verifiable_claim": True, "needs_context": False, "coverage_note": ""}
    raw = json.dumps({"candidates": [{"finishReason": "STOP", "content": {"parts": [{"text": json.dumps(plan)}]}}]}).encode()
    monkeypatch.setattr(free_review, "_http_client", lambda **kw: httpx.Client(transport=httpx.MockTransport(
        lambda r: httpx.Response(200, content=gzip.compress(raw), headers={"content-encoding": "gzip"})), **kw))
    assert free_review._generate("instructions", {}, [], free_review.ReviewPlan, cap=5, tokens=1000).no_verifiable_claim


@pytest.mark.parametrize("indexes", [[1], [0, 0], []])
def test_grounded_claim_indexes_must_exactly_cover_plan(indexes):
    plan = free_review.ReviewPlan(claims=["One claim."], scope_tests=direct_scopes(["One claim."]), queries=["one claim"], no_verifiable_claim=False,
                                 needs_context=False, coverage_note="")
    content = fact_content()
    content["content_harm"] = {k: v for k, v in content["content_harm"].items() if k not in {"level", "categories"}}
    wire = free_review.GroundedReview(**{k: v for k, v in content.items() if k not in {"claims", "sources"}},
        claims=[{"claim_index": i, "verdict": "unverifiable", "evidence_basis": "no_evidence", "explanation": "No evidence.", "evidence_ids": []} for i in indexes])
    with pytest.raises(ServiceError):
        free_review.assemble_review(wire, plan, EvidenceBundle(documents=[]))


@pytest.mark.parametrize("verdicts,suggested,expected", [
    (["supported", "disputed"], "supported", "mixed"),
    (["disputed"], "supported", "disputed"),
    (["supported", "unverifiable"], "supported", "unverifiable"),
    ([], "supported", "opinion"),
    (["opinion"], "satire", "satire"),
])
def test_overall_verdict_cannot_contradict_checked_claims(verdicts, suggested, expected):
    assert free_review.aggregate_verdict([{"verdict": v} for v in verdicts], suggested) == expected


def test_passages_preserve_source_words_and_bounds():
    text = "A primary source states a carefully qualified claim.\n" * 100
    doc = EvidenceDocument(url=SOURCE, title="NASA", text=text, retrieved_at="today")
    payload, catalog = free_review.evidence_passages(EvidenceBundle(documents=[doc]))
    assert len(catalog) > 1 and payload["documents"][0]["passages"]
    for item in catalog.values():
        assert 10 <= len(item["quote"]) <= 350
        assert free_review._normalized(item["quote"]) in free_review._normalized(text)
    assert free_review._normalized(" ".join(item["quote"] for item in catalog.values())) == free_review._normalized(text)


def test_contextual_documentation_cannot_make_a_claim_false(free_provider):
    _, _, result, _ = free_provider
    result["claims"][0].update(verdict="disputed", evidence_basis="context_only")
    reviewed = review.review_item(ReviewRequest(text="A contextual reference without direct evidence."))
    assert reviewed.fact_check.claims[0].verdict == "unverifiable"
    assert reviewed.fact_check.verdict == "unverifiable"
    assert reviewed.harm_composition.factuality_risk == 5
    assert reviewed.harm_composition.claim_risks[0].editorial_label == "unsupported"


@pytest.mark.parametrize(("mode", "verdict", "status"), [
    ("contradiction", "disputed", "concluded"),
    ("unrelated", "unverifiable", "inconclusive"),
    ("bad_citation", "unverifiable", "inconclusive"),
    ("unavailable", "unverifiable", "inconclusive"),
])
def test_presidential_follow_up_requires_direct_evidence(free_provider, monkeypatch, mode, verdict, status):
    _, searches, data, plan = free_provider
    claim = "The White House was completed in 1792."
    plan["claims"] = [claim]
    data["claims"][0].update(verdict="unverifiable", evidence_basis="no_evidence")
    data["evidence_quotes"] = []
    data["verdict"] = "unverifiable"
    quote = "White House construction began in 1792 and was completed in 1800."
    url = "https://www.nps.gov/whho/"
    original_retrieve = free_review.retrieve
    original_generate = free_review._generate

    def retrieve(queries):
        if not queries[0].endswith("official records fact check"):
            return original_retrieve(queries)
        searches.append(queries)
        if mode == "unavailable":
            raise ServiceError("evidence_unavailable")
        return EvidenceBundle(documents=[EvidenceDocument(url=url, title="National Park Service",
            text=quote, retrieved_at="2026-11-27T00:00:00Z")])

    def generate(prompt, payload, images, model, **kwargs):
        if model is not free_review.ClaimResearchResult:
            return original_generate(prompt, payload, images, model, **kwargs)
        assert payload["claims"][0]["evidence"]["documents"][0]["passages"][0]["text"] == quote
        return model(claims=[free_review.GroundedClaim(claim_index=0, verdict="disputed",
            evidence_basis="no_evidence" if mode == "unrelated" else "direct_contradiction",
            explanation="The National Park Service gives 1800 as the completion date.",
            evidence_ids=[] if mode == "unrelated" else ["INVENTED" if mode == "bad_citation" else "S1P1"])])

    monkeypatch.setattr(free_review, "retrieve", retrieve)
    monkeypatch.setattr(free_review, "_generate", generate)
    from app.review_registry import ReviewRegistry
    body = ReviewRequest(item_id="123", text=claim, context="Author: @realDonaldTrump. Posted: 2026-11-26T00:00:00Z. ")
    ReviewRegistry().observe([body])
    fact = review.fact_review(body)
    assert claim.strip(".") in searches[0]
    assert len(searches) == 2
    assert fact.claims[0].verdict == verdict
    assert fact.claim_research[0].status == status
    if mode in {"bad_citation", "unavailable"}:
        # Only the independent editor's completed search can close the interrupted upstream check.
        assert fact.final_review and fact.claim_research[0].query == "Fixture archive records"
    assert bool(fact.evidence_quotes) == (mode == "contradiction")
    if mode == "contradiction":
        assert fact.evidence_quotes[0].quote == quote
        assert fact.evidence_audit[0].url == url
    assert review.fact_review(body).cached and len(searches) == 2


def test_image_only_racist_meme_is_critical_but_needs_a_violent_call_for_100(free_provider):
    from test_images import PNG_URL

    calls, searches, data, plan = free_provider
    plan.update(claims=[], queries=[], no_verifiable_claim=True, needs_context=False)
    data.update(claims=[], sources=[], evidence_quotes=[], verdict="opinion",
                summary="A degrading racial and gender stereotype.",
                explanation="The sweeping insult is not a measurable assertion.")
    content = detailed_harm("fixture", images=True)
    content.update(score=60, level="high", categories=["dehumanization"])
    content["findings"][0].update(
        category="dehumanization", evidence_from="image", target="Black women",
        excerpt="The caricature uses exaggerated racialized features and captions portraying the depicted group as a social burden.",
        explanation="The image and captions together demean Black women.",
    )
    data["content_harm"] = content
    body = ReviewRequest(text="", item_type="comment", image_urls=[PNG_URL])
    result = review.review_item(body)

    assert result.error_code is None and result.disposition == "show"
    assert 80 <= result.harm.score < 100 and result.harm.level == "critical"
    assert result.fact_check_status == "no_verifiable_claim"
    assert result.fact_check.content_harm.findings[0].target == "Black women"
    assert result.fact_check.content_harm.findings[0].evidence_from == "image"
    assert result.fact_check.content_harm.images_assessed and not result.fact_check.sources_checked
    assert searches == []
    assert "A no-claim plan still requires a visual harm review." in calls[0]["systemInstruction"]["parts"][0]["text"]
    assert "target in an image finding" in calls[1]["systemInstruction"]["parts"][0]["text"]
    assert "PRESIDENTIAL POSTS" in calls[1]["systemInstruction"]["parts"][0]["text"]
    assert all(call["contents"][0]["parts"][1]["inlineData"] for call in calls)
    assert review.review_item(body).fact_check.cached and len(calls) == 2


@pytest.mark.parametrize("basis, expected", [("direct_contradiction", "disputed"), ("nonfactual", "unverifiable")])
def test_presidential_claim_framed_as_humor_is_kept(free_provider, basis, expected):
    from app.review_registry import ReviewRegistry
    calls, _, data, plan = free_provider
    claim = "Apollo 11 landed in 1959."
    plan["claims"] = [claim]
    data["verdict"] = "satire"
    data["claims"][0].update(verdict="satire", evidence_basis=basis)
    if basis == "nonfactual":
        data["evidence_quotes"] = []
    body = ReviewRequest(item_id="123", text=f"{claim} Very funny, isn't it?",
                         context="Author: @realDonaldTrump. Posted: 2026-11-26T00:00:00Z. ")
    ReviewRegistry().observe([body])
    fact = review.fact_review(body)
    for call in calls[:2]:
        assert "PRESIDENTIAL POSTS" in call["systemInstruction"]["parts"][0]["text"]
        request = json.loads(call["contents"][0]["parts"][0]["text"])
        assert request.get("item", request)["presidential_post"] is True
    assert fact.verdict == fact.claims[0].verdict == expected
    assert bool(fact.evidence_quotes) == (basis == "direct_contradiction")
    assert review.fact_review(body).verdict == expected
