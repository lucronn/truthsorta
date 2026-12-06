"""Share Sol editorial turns across archive cards without sharing their evidence."""

from __future__ import annotations

import json
import queue
import threading
import time
from collections import Counter
from concurrent.futures import Future, ThreadPoolExecutor
from dataclasses import dataclass
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from .budget import remaining
from .card_review import EditorialDecision, _TASK, _sol_request
from .errors import ServiceError
from .review import _REVIEW_RULES
from .review_quota import QuotaError

MAX_CARDS = 16
MAX_CHARS = 104_000
MAX_IMAGES = 12
MAX_IMAGE_BYTES = 12 * 1024 * 1024


class SearchTurn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    queries: list[str] = Field(min_length=1, max_length=3)


class CardAnswer(BaseModel):
    model_config = ConfigDict(extra="forbid")
    card_id: str
    decision: Literal["approve"] | SearchTurn | EditorialDecision


class Answers(BaseModel):
    model_config = ConfigDict(extra="forbid")
    items: list[CardAnswer] = Field(min_length=1, max_length=MAX_CARDS)


class RawAnswers(BaseModel):
    # One malformed row must not prevent validation of its neighbors.
    items: list[Any]


_SCHEMA = Answers.model_json_schema()
_BATCH = """Independently review each card in its own user message. Each attachment belongs
only to the card immediately introducing it, in the order shown. Shared parent excerpts
are background only. Do not transfer an author's words, images, source passages, omissions
or findings to another card. Return exactly one row per supplied card_id, in any order.
Use the string "approve" when there are no edits or checked limits. For research return only
{"queries":[...]}. Use the full decision object for revisions and checked limits.
Retain each passage identifier's card-specific prefix. No decisions are needed for shared context."""
_EMPTY = dict(
    queries=[],
    checked_limits=[],
    summary=None,
    explanation=None,
    claims=None,
    content_harm=None,
    rhetorical_postures=None,
    screenshot_transcripts=None,
)


def _passage_refs(fields, convert):
    """Only rewrite structured evidence references. Original wording must remain untouched."""
    fields = dict(fields)
    if fields.get("claims"):
        claims = []
        for slot in fields["claims"]:
            revision = slot.get("revision")
            if revision:
                slot = {
                    **slot,
                    "revision": {**revision, "passage_ids": [convert(p) for p in revision["passage_ids"]]},
                }
            claims.append(slot)
        fields["claims"] = claims
    if fields.get("checked_limits"):
        fields["checked_limits"] = [
            {**limit, "reviewed_passages": [convert(p) for p in limit["reviewed_passages"]]}
            for limit in fields["checked_limits"]
        ]
    return fields


@dataclass
class Turn:
    payload: dict
    images: list
    future: Future
    chars: int
    image_bytes: int
    solo: bool

    @property
    def item_id(self):
        return self.payload["original"]["item_id"]


def pack(turns):
    parents = [t.payload["original"]["context"].partition("Parent post: ")[2] for t in turns]
    shared = {p: f"T{i}" for i, p in enumerate((p for p, n in Counter(parents).items() if p and n > 1), 1)}
    groups, namespaces = [], {}
    for i, (turn, parent) in enumerate(zip(turns, parents), 1):
        prefix = f"C{i}."
        original = dict(turn.payload["original"])
        if parent in shared:
            original["context"] = original["context"].partition("Parent post: ")[0].rstrip()
            original["parent_ref"] = shared[parent]
        catalog = {prefix + key: passage for key, passage in turn.payload["source_passages"].items()}
        ids = {(p["url"], p["text"]): key for key, p in catalog.items()}
        draft = dict(turn.payload["draft"])
        draft["evidence_quotes"] = [
            {"claim_index": q["claim_index"], "passage_id": ids[q["source_url"], q["quote"]]}
            if (q["source_url"], q["quote"]) in ids
            else q
            for q in draft["evidence_quotes"]
        ]
        draft["evidence_audit"] = [
            {k: v for k, v in a.items() if k != "content_sha256"} for a in draft["evidence_audit"]
        ]
        item = {
            **turn.payload,
            "original": original,
            "draft": draft,
            "source_passages": catalog,
            "card_id": turn.item_id,
            "attachment_count": len(turn.images),
        }
        previews = [j for j, image in enumerate(turn.images) if image.get("archived_preview")]
        if previews:
            item["preview_image_indices"] = previews
        if "candidate_edits" in item:
            item["candidate_edits"] = _passage_refs(item["candidate_edits"], lambda p: prefix + p)
        groups.append((item, turn.images))
        namespaces[turn.item_id] = prefix
    return {"shared_parents": {ref: text for text, ref in shared.items()}}, groups, namespaces


def unpack(row, prefix):
    answer = CardAnswer.model_validate(row).decision
    if answer == "approve":
        return EditorialDecision(action="approve", **_EMPTY)
    if isinstance(answer, SearchTurn):
        return EditorialDecision(action="research", **{**_EMPTY, "queries": answer.queries})

    def local(reference):
        if not reference.startswith(prefix):
            raise ValueError("Passage belongs to a different card")
        return reference[len(prefix) :]

    return EditorialDecision.model_validate(_passage_refs(answer.model_dump(), local))


def request_group(header, messages, record):
    # A short shared-quota cooldown should keep a ready group intact. Longer
    # cooldowns return to the durable queue so the worker can release its leases.
    deadline = time.monotonic() + 65
    while True:
        try:
            responses, _ = _sol_request(
                _TASK + "\n" + _REVIEW_RULES + "\n" + _BATCH,
                header,
                [],
                RawAnswers,
                schema=_SCHEMA,
                groups=messages,
                cap=180,
                tokens=min(24576, 2400 + 1500 * len(messages)),
                on_usage=lambda u: record(len(messages), u),
            )
            return responses
        except QuotaError as exc:
            if exc.code != "review_openai_rate_limited" or time.monotonic() + exc.retry_after > deadline:
                raise
            time.sleep(exc.retry_after)


class BatchedEditor:
    def __init__(self, record, *, size=MAX_CARDS, parallel=8, fill_seconds=2):
        self.record = record
        self.size = size
        self.fill_seconds = fill_seconds
        self.queue = queue.Queue()
        self.calls = ThreadPoolExecutor(max_workers=parallel, thread_name_prefix="sol-request")
        self.thread = threading.Thread(target=self._dispatch, name="sol-batches", daemon=True)
        self.thread.start()

    def ask(self, payload, images, *, solo=False):
        future = Future()
        encoded_bytes = sum(len(im.get("inlineData", {}).get("data", "")) for im in images)
        turn = Turn(
            payload, images, future, len(json.dumps(payload, ensure_ascii=False)), encoded_bytes, solo
        )
        self.queue.put(turn)
        try:
            return future.result(timeout=remaining(480))
        except TimeoutError:
            future.cancel()
            raise ServiceError("deadline_exceeded") from None

    def close(self):
        self.queue.put(None)
        self.thread.join()
        self.calls.shutdown(wait=True)

    def _dispatch(self):
        carry = None
        while True:
            first = carry or self.queue.get()
            carry = None
            if first is None:
                return
            group = [first]
            chars, media, size = first.chars, len(first.images), first.image_bytes
            deadline = time.monotonic() + self.fill_seconds
            stopping = False
            while not first.solo and len(group) < self.size:
                try:
                    turn = self.queue.get(timeout=max(0, deadline - time.monotonic()))
                except queue.Empty:
                    break
                if turn is None:
                    stopping = True
                    break
                if (
                    turn.solo
                    or chars + turn.chars > MAX_CHARS
                    or media + len(turn.images) > MAX_IMAGES
                    or size + turn.image_bytes > MAX_IMAGE_BYTES
                ):
                    carry = turn
                    break
                chars += turn.chars
                media += len(turn.images)
                size += turn.image_bytes
                group.append(turn)
            self.calls.submit(self._deliver, group)
            if stopping:
                return

    def _deliver(self, group):
        group = [turn for turn in group if turn.future.set_running_or_notify_cancel()]
        if not group:
            return
        try:
            header, messages, namespaces = pack(group)
            responses = request_group(header, messages, self.record)
            rows = {}
            for row in responses.items:
                if isinstance(row, dict) and isinstance(row.get("card_id"), str):
                    item_id = row["card_id"]
                    rows[item_id] = row if item_id not in rows else None
            for turn in group:
                try:
                    decision = unpack(rows.get(turn.item_id), namespaces[turn.item_id])
                except (ValidationError, ValueError, KeyError, TypeError):
                    turn.future.set_exception(ServiceError("agent_invalid_response"))
                else:
                    turn.future.set_result(decision)
        except Exception as exc:
            for turn in group:
                if not turn.future.done():
                    turn.future.set_exception(exc)
