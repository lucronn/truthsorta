import hashlib
import json

import httpx
import pytest

from app import card_review as editor, openai_review_fallback as wire, review, review_queue
from app.errors import ServiceError
from app.evidence import EvidenceBundle, EvidenceDocument
from app.review_models import FactReview, ReviewRequest
from app.review_queue import ReviewQueue
from app.review_registry import ReviewRegistry, input_key
from app.settings import get_card_reviewer

SEARCH = editor._research_sources
SOURCE = "https://archive.example.org/council/minutes"
RECORD = "The council minutes record that Elm Bridge opened on 4 April 2014."


def decision(action="approve", **changes):
    fields = dict(queries=[], checked_limits=[], summary=None, explanation=None, claims=None,
                  content_harm=None, rhetorical_postures=None, screenshot_transcripts=None)
    return editor.EditorialDecision(action=action, **{**fields, **changes})


def original(id="31", text="Elm Bridge opened in 2015.", **kw):
    return ReviewRequest(item_id=id, text=text, **kw)


def draft(**changes):
    data = dict(summary="The author comments on a local issue.", verdict="opinion", explanation="The text is commentary.",
                claims=[], sources=[], model="mercury-3", provider="mercury", checked_at="2026-11-28T02:00:00Z",
                verification_method="no_external_evidence", sources_checked=False, fact_check_status="no_verifiable_claim",
                images_included=0, latency_ms=12, content_harm=dict(score=0, level="none", categories=[], findings=[],
                rationale="No targeted harm.", limitations=[], images_assessed=False))
    return FactReview.model_validate({**data, **changes})


def claim_edit(verdict="disputed", excerpt="Elm Bridge opened in 2015.", ids=("P1",)):
    return dict(original_index=None, revision=dict(assertion="Elm Bridge opened in 2015.", excerpt=excerpt,
                verdict=verdict, explanation="The council dates the opening to 2014." if ids else "The year needs verification.",
                evidence_from="text", passage_ids=list(ids)))


def release_backoffs(store):
    with store._connection(write=True) as db:
        db.execute("UPDATE jobs SET retry_at=0 WHERE owner IS NULL")


def test_rereading_identical_source_preserves_original_citation_record():
    digest = hashlib.sha256(RECORD.encode()).hexdigest()
    fact = draft(sources=[dict(url=SOURCE, title="Council meeting record")],
                 evidence_audit=[dict(url=SOURCE, kind="page", retrieved_at="2026-11-01", content_sha256=digest)])
    doc = EvidenceDocument(url=SOURCE, title="Later copy of the meeting record", text=RECORD, retrieved_at="2026-12-06")
    passages = list(editor._catalog(fact, [doc], []).values())
    assert passages and all(p.audit == fact.evidence_audit[0] and p.source == fact.sources[0] for p in passages)


def test_captionless_video_cannot_be_published_as_a_reviewed_claim_free_post():
    body = original(text="", media_present=True, context="Author: @realDonaldTrump. ")
    candidate = draft(verdict="no_verifiable_claim")
    # Covers an older saved assessment and a new editorial revision removing its last claim.
    assert not review.compose_saved_review(body, candidate, persist_grade=False).publishable
    revised, _ = editor._apply(body, candidate, decision("revise", claims=[]), {})
    assert revised.fact_check_status == "insufficient_evidence" and revised.verdict == "unverifiable"
    caption = body.model_copy(update={"text": "Thank you for attending."})
    assert review.compose_saved_review(caption, candidate, persist_grade=False).publishable
    image = body.model_copy(update={"image_urls": ["https://example.org/photo.jpg"]})
    assessed = candidate.model_copy(update={"images_included": 1,
        "content_harm": candidate.content_harm.model_copy(update={"images_assessed": True})})
    assert review.compose_saved_review(image, assessed, persist_grade=False).publishable


def test_sol_corrects_quoted_harm_before_publication_and_read_is_free(monkeypatch):
    body = original(text='She wrote "hang the judge." I condemn that threat.', item_type="comment", post_id="10")
    initial = draft(summary="The commenter threatens a judge.")
    bad = initial.content_harm.model_dump()
    bad.update(score=75, level="critical", categories=["incitement"], findings=[dict(
        category="incitement", status="identified", evidence_from="text", excerpt="hang the judge",
        target="the judge", explanation="The writer endorses violence.", confidence="high", source_urls=[],
        claim_indices=[], intent_evidence=None, campaign_scope=None)])
    mistaken = draft(summary=initial.summary, content_harm=bad)
    store = ReviewRegistry()
    store.observe([body])
    monkeypatch.setattr(review, "_provider_review", lambda b: mistaken)
    calls = []
    def correct(payload, images):
        calls.append(payload)
        assert payload["original"]["text"] == body.text and "christlike" in payload["card"]
        return decision("revise", summary="The commenter quotes and condemns a threat against a judge.",
                        content_harm=draft().content_harm, rhetorical_postures=[])
    monkeypatch.setattr(editor, "_ask", correct)
    final = review.fact_review(body)
    public = review.saved_review(body.item_id)
    assert public.harm.score == 0 and public.fact_check.summary == final.summary
    assert final.model == "mercury-3" and final.final_review.model == "gpt-6.2-sol"
    assert final.final_review.service_tier == "fast" and final.final_review.outcome == "revised"
    assert editor.valid_final_review(body, final) and not editor.valid_final_review(original("32"), final)
    assert review.fact_review(body).cached and len(calls) == 1


def test_final_editor_researches_gap_and_saves_an_actual_source_passage(monkeypatch):
    body, first = original(), draft()
    store = ReviewRegistry()
    store.observe([body])
    monkeypatch.setattr(review, "_provider_review", lambda b: first)
    questions = []
    def research(queries):
        questions.extend(queries)
        return EvidenceBundle(documents=[EvidenceDocument(url=SOURCE, title="Council minutes", text=RECORD,
                                                           retrieved_at=first.checked_at)])
    def decide(payload, images):
        if "research_complete" in payload:
            assert payload["source_passages"]["P1"]["text"] == RECORD
            return decision("revise", claims=[claim_edit()], summary="The author dates the bridge opening to 2015.",
                            explanation="The council minutes give a different year.")
        if "gaps_to_research" in payload:
            return decision("research", queries=["Elm Bridge opening council minutes"])
        return decision("revise", claims=[claim_edit("unverifiable", ids=())])
    monkeypatch.setattr(editor, "_research_sources", research)
    monkeypatch.setattr(editor, "_ask", decide)
    final = review.fact_review(body)
    assert questions == ["Elm Bridge opening council minutes"]
    assert final.verdict == final.claims[0].verdict == "disputed"
    assert final.evidence_quotes[0].quote == RECORD and final.claims[0].source_urls == [SOURCE]
    assert final.evidence_audit[0].content_sha256 == hashlib.sha256(RECORD.encode()).hexdigest()
    assert review.saved_review(body.item_id).harm_composition.factuality_risk > 0
    assert final.final_review.draft_hash == editor.content_hash(first)


def test_editor_repairs_search_notes_using_the_claim_order_after_its_edits():
    body, first = original(), draft()
    slot = claim_edit("unverifiable", ids=())
    seen = []

    def decide(payload, images):
        if "research_complete" not in payload:
            return decision("research", queries=["Elm Bridge opening council minutes"])
        if "validation_feedback" in payload:
            seen.append(payload["validation_feedback"])
            assert payload["outstanding_after_edits"] == {0: "Elm Bridge opened in 2015."}
            assert payload["candidate_edits"]["checked_limits"][0]["claim_index"] == 1
            index = 0
        else:
            index = 1
        return decision("revise", claims=[slot],
                        checked_limits=[dict(claim_index=index, query_index=0, reviewed_passages=[])])

    final = editor.finalize_card(body, first, ReviewRegistry(), ask=decide, research=lambda _: EvidenceBundle())
    assert seen and "each of [0]" in seen[0] and "supplied [1]" in seen[0]
    assert editor.valid_final_review(body, final)
    assert not final.pending_research() and final.claim_research[0].query == "Elm Bridge opening council minutes"


@pytest.mark.parametrize("invalid", [
    claim_edit(ids=("invented",)), claim_edit(excerpt="The town approved a new tax."),
    claim_edit(ids=()),
])
def test_invented_evidence_and_unanchored_edits_stay_private(monkeypatch, invalid):
    body = original()
    store = ReviewRegistry()
    store.observe([body])
    monkeypatch.setattr(review, "_provider_review", lambda b: draft())
    monkeypatch.setattr(editor, "_ask", lambda p, i: decision("revise", claims=[invalid]))
    with pytest.raises(ServiceError, match="invalid result"):
        review.fact_review(body)
    assert store.lookup(body) is None
    with store._connection() as db:
        assert db.execute("SELECT count(*) FROM results WHERE kind='sourced-review'").fetchone()[0] == 0
        assert db.execute("SELECT count(*) FROM card_review_drafts").fetchone()[0] == 1


def test_queue_isolates_peer_failures_and_restart_only_retries_editor(monkeypatch):
    a, b = original("41", "The first statement.", item_type="comment"), original("42", "The second statement.")
    store = ReviewQueue()
    store.observe([a,b])
    store.snapshot(["41","42"], submit=True)
    upstream, seen = [], []
    def produce(items, collect, progress):
        upstream.extend(items)
        for key in items:
            collect(key, draft())
    def flaky(payload, images):
        item = payload["original"]["item_id"]
        seen.append(item)
        if item == "41" and seen.count(item) == 1:
            raise ServiceError("agent_timeout")
        return decision()
    monkeypatch.setattr(review_queue, "batch_review", produce)
    monkeypatch.setattr(editor, "_ask", flaky)
    assert store.run_once()
    states = store.snapshot(["41","42"]).items
    assert [states[i].status for i in ["41","42"]] == ["pending", "done"]
    assert not store.lookup(a) and store.lookup(b)[1].value.final_review
    release_backoffs(store)
    restarted = ReviewQueue(store.path)
    assert restarted.run_once()
    assert restarted.snapshot(["41"]).items["41"].status == "done"
    assert len(upstream) == 2 and seen.count("41") == 2 and seen.count("42") == 1
    with store._connection() as db:
        assert db.execute("SELECT count(*) FROM card_review_drafts").fetchone()[0] == 0


def test_failed_revision_preserves_previous_card_and_cannot_reuse_its_stamp(monkeypatch):
    body = original()
    store = ReviewRegistry()
    store.observe([body])
    monkeypatch.setattr(review, "_provider_review", lambda b: draft())
    previous = review.fact_review(body)
    key, row = store.lookup(body)
    revision = previous.model_copy(update={"summary":"A changed assessment."})
    assert not editor.valid_final_review(body, revision)
    def outage(*args):
        raise ServiceError("agent_failed")
    monkeypatch.setattr(editor, "_ask", outage)
    with pytest.raises(ServiceError):
        store.publish_supplement(body, key, row.generation, revision)
    assert store.lookup(body)[1] == row
    claim = store.claim_many([key], after={key: row.generation})[key]
    with pytest.raises(ServiceError):
        store.complete(claim, revision, "sourced-review", body=body)
    store.release(claim)
    assert review.fact_review(body).final_review == previous.final_review


@pytest.mark.parametrize("response_model,tier,accepted", [
    ("gpt-6.2-sol","fast",True), ("gpt-6.2-sol-2026-11-30","priority",True),
    ("gpt-6.2-terra","fast",False), ("gpt-6.2-sol","default",False), ("gpt-6.2-sol",None,False),
])
def test_responses_transport_verifies_model_and_tier(monkeypatch, response_model, tier, accepted):
    def respond(req):
        request = json.loads(req.content)
        assert request["model"] == "gpt-6.2-sol" and request["service_tier"] == "priority"
        assert request["reasoning"]["effort"] == "medium" and request["store"] is False
        return httpx.Response(200, json=dict(status="completed", model=response_model, service_tier=tier,
            output=[{"type":"message","content":[{"type":"output_text","text":decision().model_dump_json()}]}]))
    monkeypatch.setattr(wire, "_http_client", lambda **kw: httpx.Client(transport=httpx.MockTransport(respond), **kw))
    def call():
        return wire.request_openai("Review.", {}, [], editor.EditorialDecision, cfg=get_card_reviewer(), cap=2, tokens=600, fast=True)
    if accepted:
        assert call()[0].action == "approve"
    else:
        with pytest.raises(ServiceError, match="invalid result"):
            call()


def test_search_fallback_accepts_only_urls_the_search_tool_returned(monkeypatch):
    monkeypatch.setattr(editor, "retrieve", lambda *a, **kw: EvidenceBundle())
    found = set()
    selection = [SOURCE, "https://archive.example.org/never-returned"]
    monkeypatch.setattr(editor, "request_openai", lambda *a, **kw: (editor.SearchSources(urls=selection), found))
    fetched = []
    def fetch(url, title, queries):
        fetched.append(url)
        return EvidenceDocument(url=url, title="Minutes", text=RECORD, retrieved_at="2026-12-06")
    monkeypatch.setattr(editor, "fetch_document", fetch)
    with pytest.raises(ServiceError, match="invalid result"):
        SEARCH(["bridge minutes"])
    assert not fetched
    found.add(SOURCE)
    selection.append(SOURCE)
    assert SEARCH(["bridge minutes"]).documents[0].text == RECORD
    assert fetched == [SOURCE]


def test_search_matches_tracking_variants_but_fetches_the_actual_returned_record(monkeypatch):
    actual = SOURCE + "?record=17&utm_source=search"
    suggestions = [SOURCE + "?record=17#minutes", SOURCE + "?record=18", SOURCE + "/other?record=17"]
    monkeypatch.setattr(editor, "retrieve", lambda *a, **kw: EvidenceBundle())
    monkeypatch.setattr(editor, "request_openai", lambda *a, **kw: (editor.SearchSources(urls=suggestions), {actual}))
    fetched = []
    def fetch(url, title, queries):
        fetched.append(url)
        return EvidenceDocument(url=url, title="Minutes", text=RECORD, retrieved_at="2026-12-06")
    monkeypatch.setattr(editor, "fetch_document", fetch)
    assert [doc.url for doc in SEARCH(["council record 17"]).documents] == [actual]
    assert fetched == [actual]


def test_identical_words_on_distinct_cards_get_distinct_editorial_decisions(monkeypatch):
    a, b = original("51"), original("52")
    assert input_key(a) == input_key(b)
    store = ReviewQueue()
    store.observe([a,b])
    seen = []
    def check(payload, images):
        seen.append(payload["original"]["item_id"])
        return decision()
    monkeypatch.setattr(editor, "_ask", check)
    monkeypatch.setattr(review, "_provider_review", lambda body: draft())
    assert review.fact_review(a).final_review.item_id == "51"
    assert store.snapshot(["52"]).items["52"].status != "done"
    store.snapshot(["52"], submit=True)
    monkeypatch.setattr(review_queue, "batch_review", lambda items, collect, progress: [collect(k, draft()) for k in items])
    assert store.run_once()
    assert store.lookup(b)[1].value.final_review.item_id == "52"
    assert seen == ["51","52"]


def test_finalizer_sees_attachments_and_can_correct_screenshot_attribution(monkeypatch):
    from app import free_review
    body = original(image_urls=["https://example.org/screenshot.png"], media_present=True)
    candidate = draft(images_included=1)
    candidate.content_harm.images_assessed = True
    image = {"inlineData": {"mimeType":"image/png","data":"archived-fixture"}}
    monkeypatch.setattr(free_review, "image_parts", lambda request: [image])
    def correct(payload, images):
        assert images == [image] and payload["original"]["item_id"] == body.item_id
        return decision("revise", screenshot_transcripts=[dict(image_index=0, speaker="@QuotedSpeaker",
                        text="I support the proposal.", uncertain=False)])
    monkeypatch.setattr(editor, "_ask", correct)
    reviewed = editor.finalize_card(body, candidate, ReviewRegistry())
    assert reviewed.screenshot_transcripts[0].speaker == "@QuotedSpeaker"
    assert reviewed.final_review.changed_fields == ["screenshot_transcripts"]
