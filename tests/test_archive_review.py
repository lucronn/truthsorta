import json
import threading
from concurrent.futures import Future

import httpx
import pytest

from app import archive_review as archive, card_review_batch as batch, openai_review_fallback as wire
from app.card_review import valid_final_review
from app.errors import ServiceError
from app.review_registry import ReviewRegistry, publication_key
from conftest import seed_historical_result
from test_card_review import SOURCE, RECORD, decision, draft, original


def saved(store, item, fact=None):
    store.observe([item])
    key = publication_key(item)
    seed_historical_result(store, store.claim_many([key])[key], fact or draft(), "sourced-review")
    store.remember(item, key)


def turn(item, images=()):
    payload = {
        "original": item.model_dump(),
        "draft": draft().model_dump(),
        "source_passages": {"P1": {"url": SOURCE, "text": RECORD, "title": "Minutes"}},
    }
    return batch.Turn(payload, list(images), Future(), 100, 0, False)


def test_grouped_wire_shares_parent_and_keeps_each_image_and_passage_in_its_own_message(monkeypatch):
    a = turn(
        original("501", context="Author: @a. Parent post: Shared archival parent."),
        [{"image_url": "https://images.example/a.jpg"}],
    )
    b = turn(
        original("502", context="Author: @b. Parent post: Shared archival parent."),
        [{"image_url": "https://images.example/b.jpg", "archived_preview": True}],
    )
    header, groups, prefixes = batch.pack([a, b])
    usage = []

    def handler(req):
        data = json.loads(req.content)
        assert data["model"] == "gpt-6.2-sol" and data["service_tier"] == "priority"
        assert req.content.count(b"Shared archival parent.") == 1
        assert len(data["input"]) == 3
        for message, expected, prefix in zip(data["input"][1:], [a, b], ["C1.", "C2."]):
            contents = message["content"]
            assert contents[1]["image_url"] == expected.images[0]["image_url"]
            payload = json.loads(contents[0]["text"])
            assert payload["card_id"] == expected.item_id and payload["original"]["parent_ref"] == "T1"
            assert list(payload["source_passages"]) == [prefix + "P1"]
            assert ("preview_image_indices" in payload) == (expected is b)
        return httpx.Response(
            200,
            json={
                "status": "completed",
                "model": "gpt-6.2-sol",
                "service_tier": "fast",
                "usage": {"input_tokens": 150, "output_tokens": 20},
                "output": [
                    {
                        "type": "message",
                        "content": [
                            {
                                "type": "output_text",
                                "text": json.dumps(
                                    {
                                        "items": [
                                            {"card_id": b.item_id, "decision": "approve"},
                                            {"card_id": a.item_id, "decision": "approve"},
                                        ]
                                    }
                                ),
                            }
                        ],
                    }
                ],
            },
        )

    monkeypatch.setattr(
        wire, "_http_client", lambda **kw: httpx.Client(transport=httpx.MockTransport(handler), **kw)
    )
    runner = batch.BatchedEditor(lambda n, u: usage.append((n, u)))
    try:
        runner._deliver([a, b])
        assert [a.future.result().action, b.future.result().action] == ["approve", "approve"]
        assert usage == [(2, {"input_tokens": 150, "output_tokens": 20})]
    finally:
        runner.close()
    assert prefixes["501"] != prefixes["502"] and len(groups) == 2 and header["shared_parents"]


def test_missing_duplicate_or_cross_card_evidence_cannot_sign_a_neighbor(monkeypatch):
    cards = [turn(original(str(i))) for i in range(1, 5)]
    foreign = decision(
        "revise",
        claims=[
            dict(
                original_index=None,
                revision=dict(
                    assertion="A date.",
                    excerpt="a date",
                    evidence_from="text",
                    verdict="supported",
                    explanation="Records date it.",
                    passage_ids=["C1.P1"],
                ),
            )
        ],
    )
    rows = [
        {"card_id": "1", "decision": "approve"},
        {"card_id": "2", "decision": foreign.model_dump()},
        {"card_id": "3", "decision": "approve"},
        {"card_id": "3", "decision": "approve"},
    ]
    monkeypatch.setattr(batch, "_sol_request", lambda *a, **kw: (batch.RawAnswers(items=rows), set()))
    runner = batch.BatchedEditor(lambda *a: None)
    try:
        runner._deliver(cards)
        assert cards[0].future.result().action == "approve"
        for card in cards[1:]:
            with pytest.raises(ServiceError, match="invalid result"):
                card.future.result()
    finally:
        runner.close()


def test_short_quota_cooldown_retries_the_same_group_once_capacity_returns(monkeypatch):
    from app.review_quota import QuotaError

    cards = [turn(original("851")), turn(original("852"))]
    attempts = []
    usage = []

    def respond(*args, groups, on_usage, **kw):
        ids = [item["card_id"] for item, _ in groups]
        attempts.append(ids)
        if len(attempts) == 1:
            raise QuotaError("review_openai_rate_limited", 1)
        on_usage({"input_tokens": 100})
        return batch.RawAnswers(items=[{"card_id": i, "decision": "approve"} for i in ids]), set()

    monkeypatch.setattr(batch, "_sol_request", respond)
    runner = batch.BatchedEditor(lambda n, u: usage.append((n, u)))
    try:
        runner._deliver(cards)
        assert [card.future.result().action for card in cards] == ["approve", "approve"]
        assert attempts == [["851", "852"], ["851", "852"]]
        assert usage == [(2, {"input_tokens": 100})]
    finally:
        runner.close()


def test_runner_reuses_existing_reviews_batches_once_and_resumes_failed_item(monkeypatch):
    store = ReviewRegistry()
    bodies = [original(str(i), text=f"The previously saved item {i}.") for i in range(100, 105)]
    for body in bodies:
        saved(store, body)
    calls = []

    def respond(*args, groups, on_usage, **kw):
        ids = [msg["card_id"] for msg, images in groups]
        calls.append(ids)
        on_usage({"input_tokens": 80, "input_tokens_details": {"cached_tokens": 10}, "output_tokens": 15})
        rows = [{"card_id": i, "decision": "approve"} for i in ids if len(calls) > 1 or i != "101"]
        return batch.RawAnswers(items=rows), set()

    monkeypatch.setattr(batch, "_sol_request", respond)
    first = archive.run(store, threading.Event(), workers=5, size=8, limit=5)
    assert (
        first["published"] == 4
        and first["pending"] == 1
        and first["requests"] == 1
        and first["card_turns"] == 5
    )
    assert store.lookup(bodies[1])[1].value.final_review is None
    with store._connection(write=True) as db:
        db.execute("UPDATE archive_sol_items SET retry_at=0")
        db.execute("UPDATE jobs SET retry_at=0 WHERE owner IS NULL")
    second = archive.run(store, threading.Event(), workers=5, size=8)
    assert second["published"] == 5 and second["pending"] == second["working"] == 0
    assert calls[1] == ["101"] and second["input_tokens"] == 160 and second["cached_input_tokens"] == 20
    assert all(valid_final_review(b, store.lookup(b)[1].value) for b in bodies)
    assert archive.run(store, threading.Event())["requests"] == 2


def test_historical_revision_never_binds_old_findings_to_edited_observation(monkeypatch):
    store = ReviewRegistry()
    before = original("650", text="Original archived words.")
    saved(store, before)
    current = before.model_copy(update={"text": "New and different words."})
    store.observe([current])
    monkeypatch.setattr(
        batch,
        "_sol_request",
        lambda *a, **kw: (batch.RawAnswers(items=[{"card_id": "650", "decision": "approve"}]), set()),
    )
    result = archive.run(store, threading.Event(), workers=1, limit=1)
    assert result["published"] == 1 and valid_final_review(before, store.lookup(before)[1].value)
    assert store.observed("650").text == current.text
    with pytest.raises(ServiceError, match="content changed"):
        store.saved_input("650", current=True)


def test_already_signed_and_local_routine_never_spend_an_archive_call(monkeypatch):
    from app.card_review import finalize_card
    from app.free_review import routine_review

    store = ReviewRegistry()
    first = original("801")
    saved(store, first, finalize_card(first, draft(), store))
    routine = original("802", text="thank you sir", item_type="comment")
    saved(store, routine, routine_review(routine))
    monkeypatch.setattr(batch, "_sol_request", lambda *a, **kw: pytest.fail("Already reviewed"))
    result = archive.run(store, threading.Event(), workers=2)
    assert result["total"] == result["already_reviewed"] == 1 and result["requests"] == 0
