"""Offline, synthetic public records used only to exercise passage-level grounding."""

from collections import Counter
import json

import pytest
from pydantic import ValidationError

from app import contextual_rebuttal as context, free_review, openai_review_fallback as fallback
from app.evidence import EvidenceBundle, EvidenceDocument
from app.errors import ServiceError
from app.review_assertions import display_fact_review
from app.review_models import FactReview, ReviewRequest
from app.settings import get_review_settings
from test_reader import direct_scopes, fact_content, hosted_provider
from test_free_review import free_provider
from test_review_batch import batch_provider


CLAIM = "The repairs are completely finished."
BASELINE = "HUD repair program completion figures fiscal year 2024"
COUNTER = "HUD inspector general repair certifications audit inspection records"
SCOPE = dict(
    claim_index=0,
    metric="project completion",
    group=None,
    timeframe=None,
    premise="The passage portrays the repair program as complete.",
    baseline_query=BASELINE,
    counter_query=COUNTER,
)
BODY = ReviewRequest(item_id="992", text=CLAIM)


def record(url, title, text):
    return EvidenceDocument(url=url, title=title, text=text, retrieved_at="2025-03-01T00:00:00Z")


def prior():
    return FactReview(
        **fact_content(
            verdict="unverifiable",
            claims=[
                dict(
                    claim=CLAIM,
                    verdict="unverifiable",
                    explanation="The follow-up search did not find evidence that settles this assertion.",
                    source_urls=[],
                )
            ],
            sources=[],
        ),
        model="fixture",
        provider="mercury",
        checked_at="2025-03-01",
        sources_checked=False,
        images_included=0,
        latency_ms=1,
        verification_method="no_external_evidence",
    )


@pytest.fixture
def records(monkeypatch):
    calls, searches, options = [], [], {}
    real_generate = free_review._generate
    documents = {
        BASELINE: [
            record(
                "https://www.hud.gov/fixture-data",
                "HUD program records",
                "HUD reported that 40 of 100 approved projects had closed in fiscal 2024.",
            )
        ],
        COUNTER: [
            record(
                "https://www.hudoig.gov/fixture-audit",
                "HUD Office of Inspector General audit",
                "The HUD Office of Inspector General documented that 43 repairs remained open and six certifications preceded inspection.",
            )
        ],
    }

    def search(query, cfg, role):
        searches.append(query)
        if options.get("outage") and query == COUNTER:
            raise ServiceError("evidence_unavailable")
        return EvidenceBundle(documents=documents[query])

    def generate(instructions, payload, images, model, **kwargs):
        if model not in (context.SavedScopes, context.PassageCheck, context.ContextAnswer):
            return real_generate(instructions, payload, images, model, **kwargs)
        calls.append(model.__name__)
        if model is context.SavedScopes:
            return model(scope_tests=[SCOPE])
        if model is context.PassageCheck:
            return model(
                baseline="established" if payload["proposed"]["baseline"] else None,
                overlooked_ids=["cS1P1"]
                if options.get("overlooked") and len(payload["proposed"]["counter_context"]) == 1
                else [],
                counter_context=[options.get("relationship", "contradicts_framing")]
                * len(payload["proposed"]["counter_context"]),
            )
        assert model is context.ContextAnswer
        base = dict(
            publisher="HUD",
            verb="reported",
            fact="that 40 of 100 approved projects had closed in fiscal 2024.",
            topic="",
            authority="official_data",
            passage_id="bS1P1",
        )
        point = dict(
            publisher="HUD Office of Inspector General",
            verb="documented",
            authority="watchdog",
            passage_id="cS1P1",
        )
        corrections = [
            {**point, "fact": "that 43 repairs remained open.", "topic": "Open repairs"},
            {**point, "fact": "that six certifications preceded inspection.", "topic": "Inspection timing"},
        ]
        if options.get("invalid"):
            corrections[0].update(options["invalid"])
        if options.get("overlooked") and not payload.get("also_evaluate_these_passages"):
            corrections = corrections[:1]
        return model(
            baseline=base if documents[BASELINE] else None,
            counter_context=corrections if documents[COUNTER] else [],
        )

    monkeypatch.setattr(context, "_search_role", search)
    monkeypatch.setattr(free_review, "_generate", generate)
    return documents, calls, searches, options


def run():
    scope = context.ScopeTest(**SCOPE)
    return context.contextualize(BODY, prior(), {0: scope}, get_review_settings())


def test_a_verified_report_keeps_unrelated_sources_and_rejects_mismatched_citations(records):
    from app.review_models import Source

    saved = prior()
    saved.sources.append(Source(url="https://www.hud.gov/separate", title="Separate record"))
    result = context.contextualize(BODY, saved, {0: context.ScopeTest(**SCOPE)}, get_review_settings())
    assert saved.sources[0] in result.sources
    assert saved.sources[0].url not in result.claims[0].source_urls
    with pytest.raises(ValidationError):
        FactReview.model_validate({**result.model_dump(), "evidence_quotes": []})


def test_unrelated_engine_hits_cannot_reach_the_reviewer(monkeypatch):
    query = "ICE removals annual statistics"
    calls = []

    def fake_discovery(q, cfg):
        calls.append(q)
        return EvidenceBundle(
            documents=[record("https://en.wikipedia.org/wiki/U", "U", "Unrelated search hit")]
        )

    def fake_read(url, title, queries):
        assert queries == [query]
        return record(url, title, "Fixture source text")

    monkeypatch.setattr(context, "_discover", fake_discovery)
    monkeypatch.setattr(context, "fetch_document", fake_read)
    for role, domain in [("baseline", "ice.gov"), ("counter", "gao.gov")]:
        bundle = context._search_role(query, get_review_settings(), role)
        assert len(bundle.documents) == 1 and domain in bundle.documents[0].url
    assert calls == [query, query]


def test_hosted_search_rejects_unreturned_records(monkeypatch):
    from dataclasses import replace

    cfg = replace(get_review_settings(), provider="openai_fallback")

    def hosted(instructions, payload, images, model, **options):
        assert options["search"] and payload == {"query": BASELINE}
        return model(records=[{"url": "https://www.hud.gov/fixture", "title": "Fixture report"}]), set()

    monkeypatch.setattr(fallback, "request_openai", hosted)
    with pytest.raises(ServiceError, match="invalid"):
        context._discover(BASELINE, cfg)


def test_report_heading_can_supply_fiscal_year_but_cannot_supply_a_missing_statistic():
    quote = "The agency counted 1,234 completed projects in the program."
    doc = record("https://www.hud.gov/fixture", "HUD fiscal year 2024 report", "FY 2024\n" + quote)
    selected = context.SelectedFinding(
        publisher="HUD",
        verb="reported",
        topic="",
        authority="official_data",
        passage_id="bS1P1",
        fact="that it counted 1,234 completed projects in fiscal year 2024.",
    )
    refs = {"bS1P1": ("baseline", doc, quote)}
    assert context._resolve_finding(selected, "baseline", refs).quote == quote
    for wrong in (
        "that it counted 1,235 completed projects in fiscal year 2024.",
        "that it counted 1,234 completed projects in fiscal year 2025.",
    ):
        with pytest.raises(ServiceError):
            context._resolve_finding(selected.model_copy(update={"fact": wrong}), "baseline", refs)


def test_routes_before_search_and_validates_all_indexes():
    direct = "Apollo 11 landed on the Moon in July 1969."
    params = dict(
        claims=[CLAIM, direct],
        queries=["Verify " + CLAIM],
        no_verifiable_claim=False,
        needs_context=False,
        coverage_note="",
    )
    plan = free_review.ReviewPlan(
        **params, scope_tests=[SCOPE, {**direct_scopes([direct])[0], "claim_index": 1}]
    )
    assert free_review.evidence_queries(plan) == [direct.rstrip(".")]
    mixed = plan.model_copy(update={"needs_context": True, "queries": [
        '  “Please verify the repairs are completely finished”', 'Search: Verify repairs',
        'Historical usage of the phrase in housing campaigns',
    ]})
    assert free_review.evidence_queries(mixed) == [direct.rstrip("."), mixed.queries[-1]]
    for tests in ([], [SCOPE, SCOPE], [{**SCOPE, "counter_query": "Verify " + CLAIM}, plan.scope_tests[1]]):
        with pytest.raises(ValidationError):
            free_review.ReviewPlan(**params, scope_tests=tests)


def test_anonymous_hosted_review_scopes_before_search(records, monkeypatch):
    from app.review import fact_review

    def use_contextual_scope(form, envelope):
        if form == "ReviewPlan":
            part = envelope["output"][0]["content"][0]
            plan = json.loads(part["text"])
            plan.update(scope_tests=[SCOPE], queries=[])
            part["text"] = json.dumps(plan)

    calls = hosted_provider(monkeypatch, prior().model_dump(), use_contextual_scope)
    monkeypatch.setattr(free_review, "retrieve", lambda *_: pytest.fail("A vague claim received a direct search"))
    body = ReviewRequest(text=CLAIM)
    fact = fact_review(body)
    assert not any("tools" in json.loads(request.content) for request in calls)
    assert len(calls) == 2 and set(records[2]) == {BASELINE, COUNTER}
    assert fact.claim_research[0].rebuttal.status == "disputed_context"
    assert fact_review(body).cached and len(calls) == 2


def test_public_failure_copy_preserves_specific_limit_and_distinguishes_completed_research():
    from app.review_models import ClaimResearch

    data = prior()
    claim = data.claims[0]
    noisy = "The follow-up search did not find evidence that settles this assertion. The available sources did not settle this claim."
    claim.explanation = noisy + " Search: verify repair status"
    assert display_fact_review(data).claims[0].explanation == "Awaiting source verification."
    data.claim_research = [ClaimResearch(claim_index=0, status="inconclusive", query=BASELINE, sources_reviewed=2)]
    assert display_fact_review(data).claims[0].explanation == "Insufficient public data."
    claim.explanation = noisy + " The 2024 ledger excludes county projects."
    assert display_fact_review(data).claims[0].explanation == "The 2024 ledger excludes county projects."
    claim.explanation = "The follow-up search did not locate a 2024 county breakdown.\nQuery B: internal terms"
    assert display_fact_review(data).claims[0].explanation == "The reviewed records did not identify a 2024 county breakdown."


def test_sourced_correction_preserves_provenance_and_is_reused(records):
    _, calls, searches, _ = records
    result = run()
    note = result.claim_research[0]
    assert note.rebuttal.status == "disputed_context" and result.claims[0].verdict == "disputed"
    assert "group being compared or the comparison period" in note.rebuttal.framing
    assert note.rebuttal.baseline.sentence.startswith("HUD reported that 40 of 100")
    assert [p.topic for p in note.rebuttal.counter_context] == ["Open repairs", "Inspection timing"]
    assert Counter(searches) == Counter([BASELINE, COUNTER]) and calls == ["ContextAnswer", "PassageCheck"]
    assert {p.source_url for p in note.rebuttal.points} == set(result.claims[0].source_urls)
    assert all(
        p.quote in next(d.text for ds in records[0].values() for d in ds if d.url == p.source_url)
        for p in note.rebuttal.points
    )
    assert result.content_harm == prior().content_harm and not result.pending_research()
    assert FactReview.model_validate_json(result.model_dump_json()) == result
    assert run() == result and len(searches) == 2 and len(calls) == 2


@pytest.mark.parametrize(
    "mode, badge",
    [
        ("only", "baseline_documented"),
        ("wrong_population", "baseline_documented"),
        ("empty", "unverifiable_baseline"),
        ("outage", None),
    ],
)
def test_partial_empty_and_interrupted_research(records, mode, badge):
    docs, _, searches, options = records
    if mode in {"empty", "only"}:
        docs[COUNTER] = []
    if mode == "empty":
        docs[BASELINE] = []
    if mode == "outage":
        options["outage"] = True
    if mode == "wrong_population":
        options["relationship"] = "context_only"
    fact = run()
    note = fact.claim_research[0]
    assert fact.claims[0].verdict == "unverifiable" and set(searches) == {BASELINE, COUNTER}
    if badge:
        assert note.rebuttal.status == badge and not fact.pending_research()
    else:
        assert note.rebuttal is None and fact.pending_research() == {0: CLAIM}


@pytest.mark.parametrize(
    "invalid",
    [
        {"passage_id": "bS1P1"},
        {"publisher": "Invented Council"},
        {"fact": "that 99 repairs remained open."},
        {"fact": "that 43 reckless repairs remained open."},
        {"topic": "Search: Verify"},
    ],
)
def test_bad_attribution_reference_or_public_copy_cannot_publish(records, invalid):
    records[3]["invalid"] = invalid
    fact = run()
    assert fact.pending_research() and fact.claim_research[0].rebuttal is None


def test_saved_inconclusive_uses_contextual_route_and_preserves_original(records, monkeypatch):
    from app.review_models import ClaimResearch

    saved = prior()
    saved.claim_research = [
        ClaimResearch(claim_index=0, query="Verify " + CLAIM, status="inconclusive", sources_reviewed=0)
    ]
    cfg = get_review_settings()
    monkeypatch.setattr(fallback, "get_openai_review_fallback", lambda: cfg)
    corrected = fallback.supplement_review(BODY, saved, contextual_only=True)
    assert corrected.claim_research[0].rebuttal.status == "disputed_context"
    assert saved.claims[0].verdict == "unverifiable" and corrected.content_harm == saved.content_harm
    assert "follow-up search" not in display_fact_review(saved).claims[0].explanation
    assert fallback.supplement_review(BODY, corrected, contextual_only=True) is corrected


def test_an_overlooked_second_finding_reuses_the_same_two_searches(records):
    _, calls, searches, options = records
    options["overlooked"] = True
    report = run().claim_research[0].rebuttal
    assert len(report.counter_context) == 2 and len(searches) == 2
    assert Counter(calls) == {"ContextAnswer": 2, "PassageCheck": 2}


def test_custody_counts_cannot_dispute_an_undefined_deportation_share():
    from types import SimpleNamespace

    phrase = "These criminal immigrants have been mostly deported to their countries of origin."
    scope = context.ScopeTest(**{**SCOPE, "metric": None})
    for quote in (
        "Federal prisons reported the number of noncitizens in custody in a prior year.",
        "Of people released from federal custody, 76 percent were removed during the period.",
    ):
        assert not context._scope_allows_counter(phrase, scope, SimpleNamespace(quote=quote))
    assert context._scope_allows_counter(
        phrase,
        scope,
        SimpleNamespace(quote="The agency documented that no such operation took place during this period."),
    )


def test_single_review_routes_before_retrieval(free_provider, records):
    from app.review import review_item
    from app.review_registry import ReviewRegistry

    calls, generic_searches, result, plan = free_provider
    plan.update(claims=[CLAIM], queries=["Verify " + CLAIM], scope_tests=[SCOPE])
    result.update(
        verdict="unverifiable",
        claims=[
            dict(verdict="unverifiable", explanation="The group is undefined.", evidence_basis="no_evidence")
        ],
        evidence_quotes=[],
    )
    ReviewRegistry().observe([BODY])
    item = review_item(BODY)
    assert item.error_code is None and item.fact_check.claim_research[0].rebuttal.status == "disputed_context"
    assert len(calls) == 2 and generic_searches == [] and set(records[2]) == {BASELINE, COUNTER}
    assert review_item(BODY).fact_check.cached and len(records[2]) == 2


def test_batch_uses_the_same_research_route(batch_provider, records):
    from app.review_queue import ReviewQueue

    _, generic_searches, options = batch_provider
    options["contextual"] = {"claims": [CLAIM], "queries": ["Verify " + CLAIM], "scope_tests": [SCOPE]}
    options["no_evidence"] = True
    queue = ReviewQueue()
    queue.observe([BODY])
    queue.snapshot([BODY.item_id], submit=True)
    queue.run_once()
    entry = queue.snapshot([BODY.item_id]).items[BODY.item_id]
    assert (
        entry.status == "done"
        and entry.result.fact_check.claim_research[0].rebuttal.status == "disputed_context"
    )
    assert generic_searches == [] and set(records[2]) == {BASELINE, COUNTER}
