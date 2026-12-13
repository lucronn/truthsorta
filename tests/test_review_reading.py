import pytest
from fastapi.testclient import TestClient

from app import main, review
from conftest import seed_historical_result
from app.review_assertions import post_has_claim
from app.review_models import FactReview
from app.review_registry import ReviewRegistry, input_key, observed_input
from test_rankings import item
from test_reader import SOURCE, detailed_harm, fact_content


@pytest.mark.parametrize("binding", ["bound", "alias", "committed"])
def test_all_reader_routes_use_current_claim_evidence_without_changing_the_cache(monkeypatch, binding):
    insult = "Everyone asking about the schedule is a fool."
    post = item(772, text="The commission adopted the plan. Construction is going quickly. " + insult)
    store = ReviewRegistry()
    body = observed_input(post)
    store.observe([body], [post])
    finding = "The signed minutes confirm that the commission adopted the plan."
    harm = detailed_harm(insult)
    harm["findings"][0].update(target="Residents asking about the schedule",
                               explanation="The author insults residents asking for the construction schedule.")
    fact = FactReview(**fact_content(
        summary="Neither the plan nor the pace of construction could be verified.",
        explanation="Both assertions are unverified.",
        verdict="unverifiable",
        claims=[
            {"claim": "The commission adopted the plan.", "verdict": "supported",
             "explanation": finding, "source_urls": [SOURCE]},
            {"claim": "Construction is going quickly.", "verdict": "unverifiable",
             "explanation": "The minutes give no construction schedule.", "source_urls": []},
        ], content_harm=harm),
        model="fixture", checked_at="2026-11-28T12:00:00Z", verification_method="web_sources",
        sources_checked=True, images_included=0, latency_ms=0, fact_check_status="insufficient_evidence",
        claim_research=[
            {"claim_index": 0, "status": "concluded", "query": "Adopted plan minutes", "sources_reviewed": 1},
            {"claim_index": 1, "status": "inconclusive", "query": "Construction timeline", "sources_reviewed": 0},
        ])
    key = input_key(body) if binding == "committed" else "fixture-check"
    assert seed_historical_result(store, store.claim_many([key])[key], fact, "sourced-review")
    if binding != "committed":
        store.remember(body, key)
    if binding == "alias":
        with store._connection(write=True) as db:
            db.execute("DELETE FROM item_reviews WHERE item_id=?", (post.id,))
    with store._connection() as db:
        original = db.execute("SELECT * FROM results").fetchall()
        bindings = db.execute("SELECT * FROM item_reviews").fetchall()

    monkeypatch.setattr(review, "_provider_review", lambda *_: pytest.fail("reader requested a new review"))
    monkeypatch.setattr(main, "_client", lambda: pytest.fail("reader contacted upstream"))
    api = TestClient(main.create_app())
    records = [
        api.get("/reviews/772").json(),
        api.post("/reviews/lookup", json={"item_ids": [post.id]}).json()["items"][post.id]["result"],
        api.get("/editorial/posts/772").json()["review"],
        api.get("/editorial/feed").json()["items"][0]["review"],
        api.get("/rankings").json()["harmful_posts"][0]["review"],
    ]
    for record in records:
        assert record["fact_check"]["summary"] == finding
        assert "1 supported" in record["fact_check"]["explanation"]
        assert "1 with insufficient public data" in record["fact_check"]["explanation"]
        assert record["fact_check"]["checked_at"] == fact.checked_at
        assert record["harm_composition"]["evidence_status"] == "gaps"
        assert record["content_harm"]["score"] == fact.content_harm.score
    with store._connection() as db:
        assert db.execute("SELECT * FROM results").fetchall() == original
        assert db.execute("SELECT * FROM item_reviews").fetchall() == bindings
        assert db.execute("SELECT count(*) FROM review_queue").fetchone()[0] == 0


def test_legacy_no_claim_requires_an_explicit_result_for_assessable_content():
    post = item(773, text="Happy Thanksgiving to everyone!")
    body = observed_input(post)
    value = FactReview(**fact_content(
        summary="The post wishes everyone a happy Thanksgiving.",
        explanation="The item is a holiday greeting, not a substantive factual assertion.",
        verdict="opinion", claims=[], sources=[], content_harm=detailed_harm(score=0)),
        model="fixture", checked_at="2026-11-26T12:00:00Z", verification_method="no_external_evidence",
        sources_checked=False, images_included=0, latency_ms=0)
    def read(request, fact):
        return review.compose_saved_review(request, fact, persist_grade=False)

    saved = read(body, value)
    assert saved.publishable and saved.fact_check.verdict == "no_verifiable_claim"
    assert saved.fact_check.summary == value.summary
    assert value.verdict == "opinion" and value.fact_check_status is None
    for changed in [
        value.model_copy(update={"explanation": "The sources could not settle the claim."}),
        value.model_copy(update={"fact_check_status": "insufficient_evidence"}),
    ]:
        assert not read(body, changed).publishable
    for unseen in [body.model_copy(update={"text": "", "media_present": True}),
                   body.model_copy(update={"text": "RT: https://example.org/video"})]:
        assert not read(unseen, value).publishable


@pytest.mark.parametrize("assertion,explanation,expected", [
    ("The post’s chart claims that construction jobs rose by 14,000.", "The payroll archive uses a different baseline.", True),
    ("The chart’s headline states that employment was falling.", "The headline is legible in the image.", True),
    ("Military deaths in the Civil War totaled 650,000.", "The chart lists the Civil War at 650,000; the cited archive gives a range.", True),
    ("Military deaths in the Civil War totaled 650,000.", "The archive chart lists the Civil War at 650,000.", False),
    ("Military deaths in the Civil War totaled 850,000.", "The chart lists the Civil War at 650,000; a later estimate gives 850,000.", False),
    ("The chart’s title reads “APEC CHINA 2026”.", "The banner is legible in the image.", False),
])
def test_claims_filter_recovers_visible_chart_claims_without_using_external_figures_as_post_text(assertion, explanation, expected):
    post = item(774).model_copy(update={"content_text": ""})
    media = {"type": "image", "url": "https://example.org/graphic.png"}
    post = type(post).model_validate({**post.model_dump(), "media_attachments": [media]})
    body = observed_input(post)
    fact = FactReview(**fact_content(summary="The post shares a chart.", content_harm=detailed_harm(images=True, score=0),
        claims=[{"claim": assertion, "verdict": "supported", "explanation": explanation, "source_urls": [SOURCE]}]),
        model="fixture", checked_at="2026-11-26T12:00:00Z", verification_method="web_sources",
        sources_checked=True, images_included=1, latency_ms=0)
    assert post_has_claim(body, fact) is expected
    assert not post_has_claim(body, fact.model_copy(update={"images_included": 0}))


def test_claims_filter_recognizes_an_audited_policy_graphic_without_inventing_a_transcript_or_completing_pending_research():
    post = item(775)
    post = type(post).model_validate({**post.model_dump(), "content_text": "",
                                      "media_attachments": [{"type": "image", "url": "https://example.org/policy.png"}]})
    body = observed_input(post)
    store = ReviewRegistry()
    store.observe([body], [post])
    evidence = dict(summary="The graphic lists administration achievements in deregulation and energy production.",
                    content_harm=detailed_harm(images=True, score=0), claims=[
                        {"claim": "Achieved net deregulation", "verdict": "supported",
                         "explanation": "The agency documents the rules it removed.", "source_urls": [SOURCE]},
                        {"claim": "Transport costs fell", "verdict": "unverifiable",
                         "explanation": "The source covers regulation only.", "source_urls": []}])
    fact = FactReview(**fact_content(**evidence), model="fixture", checked_at="2026-11-26T12:00:00Z",
                      verification_method="web_sources", sources_checked=True, images_included=1, latency_ms=0,
                      fact_check_status="insufficient_evidence",
                      evidence_quotes=[{"claim_index": 0, "source_url": SOURCE, "quote": "The agency removed the regulations."}],
                      evidence_audit=[{"url": SOURCE, "retrieved_at": "2026-11-26", "content_sha256": "a" * 64, "kind": "page"}])
    assert post_has_claim(body, fact)
    rated = review.compose_saved_review(body, fact, persist_grade=False)
    assert rated.publishable and rated.fact_check.pending_research() == {1: "Transport costs fell."}
    assert rated.harm_composition.claim_risks[0].editorial_label == "unsupported"
    assert not post_has_claim(body, fact.model_copy(update={"evidence_audit": []}))
    assert not post_has_claim(body, fact.model_copy(update={"summary": "An uncaptioned photo of an agency building."}))
    payload = fact.model_dump()
    payload["claim_research"] = [{"claim_index": 1, "query": "Transport costs", "status": "inconclusive", "sources_reviewed": 1}]
    complete = FactReview.model_validate(payload)
    key = input_key(body)
    assert seed_historical_result(store, store.claim_many([key])[key], complete, "sourced-review")
    feed = TestClient(main.create_app()).get("/editorial/feed?filter=claims").json()
    result = feed["items"][0]["review"]
    assert result["has_post_claim"] and result["fact_check"]["screenshot_transcripts"] == []
