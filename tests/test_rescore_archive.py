from contextlib import closing
from importlib import import_module
import json
import sqlite3

from app.claim_risk import claim_identity
from app.free_review import routine_review
from app.review import saved_review
from app.review_models import ClaimResearch, ReviewRequest, SeverityEvidence
from app.review_registry import ReviewRegistry, input_key, publication_key
from conftest import seed_historical_result
from test_harm_composition import fact
from test_images import PNG_URL

archive = import_module("scripts.rescore-archive")


def post(item_id):
    return ReviewRequest(item_id=item_id, post_id=item_id, text="A statement.",
                         context="Author: @realDonaldTrump. Posted: 2026-11-25T12:00:00Z. ")


def saved(store, item, record):
    store.observe([item])
    key = publication_key(item)
    assert seed_historical_result(store, store.claim_many([key])[key], record, "sourced-review")
    store.remember(item, key)


def evidence(store):
    with store._connection() as db:
        return [tuple(row) for row in db.execute("""
            SELECT i.*, r.*, h.payload FROM item_reviews i JOIN results r ON r.key=i.result_key
            JOIN review_history h USING(result_key) ORDER BY i.item_id
        """)]


def test_offline_rescore_uses_the_saved_speaker_and_covers_each_claim_once():
    store = ReviewRegistry()
    saved(store, post("1"), fact("opinion"))
    saved(store, post("2"), fact("supported"))
    reply = ReviewRequest(item_id="3", post_id="1", text="A reply.", item_type="comment")
    record = fact("mixed", ["disputed", "unverifiable", "unverifiable"])
    record.claims[2].claim = record.claims[1].claim
    saved(store, reply, record)
    saved(store, post("4"), fact("unverifiable", []))
    store.observe([post("1").model_copy(update={"context": "Different attribution"}), post("5")])
    detached = store.claim_many(["orphan"])["orphan"]
    assert seed_historical_result(store, detached, fact("unverifiable"), "sourced-review")
    before = evidence(store)
    preview = archive.rescore(store.path)
    assert preview["failed"] == preview["missing_grade"] == 4
    assert preview["written"] == preview["verified"] == 0

    report = archive.rescore(store.path, apply=True)
    assert report["failed"] == 0
    assert report["unbound_results"] == report["unbound_items"] == 1
    assert report["selected"] == report["verified"] == report["written"] == 4
    assert report["no_extracted_claim"] == report["post_claims"] == 1
    assert report["comment_claims"] == 2
    assert report["verified_claims"] == report["unsupported"] == 3
    assert saved_review("1", historical=True, store=store).harm_composition.speaker.role == "us_president"
    assert saved_review("3", store=store).harm_composition.speaker.role == "ordinary_or_unknown"
    assert archive.rescore(store.path, apply=True)["written"] == 0
    assert archive.rescore(store.path)["failed"] == 0
    assert evidence(store) == before


def test_verifier_rejects_a_saved_grade_with_a_missing_claim():
    store = ReviewRegistry()
    saved(store, post("1"), fact("unverifiable"))
    assert archive.rescore(store.path, apply=True)["verified"] == 1
    with store._connection(write=True) as db:
        value = json.loads(db.execute("SELECT payload FROM results WHERE kind='composed-harm'").fetchone()[0])
        value["composition"]["claim_risks"] = []
        db.execute("UPDATE results SET payload=? WHERE kind='composed-harm'", (json.dumps(value),))
    report = archive.rescore(store.path)
    assert report["failed_ids"] == ["1"]
    assert report["verified_claims"] == 0


def test_verifier_follows_the_selected_archives_research_ledger(tmp_path):
    store = ReviewRegistry(tmp_path / "other" / "scores.sqlite3")
    item = post("2").model_copy(update={"text": "The bridge opened in 2015."})
    record = fact("unverifiable")
    record.claims[0].claim = item.text
    record.claim_research = [ClaimResearch(claim_index=0, query="Bridge opening date",
                                           status="inconclusive", sources_reviewed=2)]
    saved(store, item, record)
    ledger = store.path.parent / "claim-recovery" / "claims.sqlite3"
    ledger.parent.mkdir()
    with closing(sqlite3.connect(ledger, isolation_level=None)) as db:
        db.execute("CREATE TABLE claims(identity TEXT PRIMARY KEY, post_id TEXT, state TEXT, outcome TEXT)")
        db.execute("INSERT INTO claims VALUES (?, ?, 'pending', NULL)", (claim_identity(item, record, 0), item.item_id))
        assert archive.rescore(store.path, apply=True)["unsupported"] == 1
        db.execute("UPDATE claims SET state='done', outcome='insufficient_record'")
    assert archive.rescore(store.path)["missing_grade"] == 1
    assert archive.rescore(store.path, apply=True)["lie"] == 1


def test_rescore_revisits_a_concurrently_replaced_revision(monkeypatch):
    store = ReviewRegistry()
    item = post("1")
    saved(store, item, fact("supported"))
    key = publication_key(item)
    initial_check = archive.check_item

    def change_during_check(*args):
        counts = initial_check(*args)
        monkeypatch.setattr(archive, "check_item", initial_check)
        claim = store.claim_many([key], after={key: 1})[key]
        assert seed_historical_result(store, claim, fact("unverifiable"), "sourced-review")
        return counts

    monkeypatch.setattr(archive, "check_item", change_during_check)
    report = archive.rescore(store.path, apply=True)
    assert report["verified"] == report["verified_claims"] == 1
    assert archive.rescore(store.path)["failed"] == 0


def test_all_reviewed_compares_posts_and_replies_and_reserves_100_for_supported_visuals():
    store = ReviewRegistry()
    original = post("1")
    record = fact("disputed")
    record.content_harm.findings[0].excerpt = original.text
    record.content_harm.score = 55
    record.content_harm.level = "high"
    saved(store, original, record)

    reply = ReviewRequest(item_id="2", post_id="1", item_type="comment", text="Attack them now.")
    text = fact("supported")
    text.content_harm.score = 100
    text.content_harm.level = "critical"
    text.content_harm.categories = ["incitement"]
    call = text.content_harm.findings[0]
    call.category, call.confidence, call.excerpt = "incitement", "high", reply.text
    saved(store, reply, text)
    visual = text.model_copy(deep=True)
    visual.content_harm.images_assessed = True
    visual.images_included = 1
    visual.content_harm.findings[0].severity_evidence = SeverityEvidence(kind="violent_call", supports_call_index=None)
    visual.content_harm.findings.append(call.model_copy(update={
        "category": "direct_violence", "evidence_from": "image",
        "excerpt": "An illustration of the same target being attacked.",
        "severity_evidence": SeverityEvidence(kind="violent_act", supports_call_index=0),
    }))
    saved(store, reply.model_copy(update={"item_id": "3", "image_urls": [PNG_URL]}), visual)
    thanks = reply.model_copy(update={"item_id": "4", "text": "Thank you sir"})
    saved(store, thanks, routine_review(thanks))
    saved(store, reply.model_copy(update={"item_id": "5", "text": "MAGA"}), fact("opinion"))
    saved(store, reply.model_copy(update={"item_id": "6", "text": "Unknown evidence."}),
          fact("unverifiable", [], fact_check_status="insufficient_evidence"))
    before = evidence(store)

    preview = archive.rescore(store.path, all_reviewed=True)
    assert preview["selected"] == preview["missing_grade"] == 3
    assert preview["written"] == 0
    report = archive.rescore(store.path, apply=True, all_reviewed=True)
    assert report["failed"] == 0
    assert report["verified"] == report["written"] == 3
    assert report["skipped_routine"] == 2
    assert report["skipped_unpublished"] == 1
    assert report["posts"]["before"]["100"] == report["posts"]["changed"] == 1
    assert report["posts"]["after"]["100"] == 0
    assert report["comments"]["before"]["100"] == report["comments"]["verified"] == 2
    assert report["comments"]["after"]["100"] == report["comments"]["changed"] == 1
    assert saved_review("2", store=store).harm.score < 100
    assert saved_review("3", store=store).harm.score == 100
    assert archive.rescore(store.path, apply=True, all_reviewed=True) == {**report, "written": 0}
    assert archive.rescore(store.path, all_reviewed=True) == {**report, "written": 0}
    assert evidence(store) == before


def test_all_reviewed_includes_legacy_alias_and_committed_review_without_changing_bindings():
    store = ReviewRegistry()
    alias = ReviewRequest(item_id="2", post_id="1", item_type="comment", text="A legacy reply.")
    current = alias.model_copy(update={"item_id": "3", "text": "A second reply."})
    store.observe([alias, current, post("4")])
    for key in ("legacy", publication_key(current)):
        assert seed_historical_result(store, store.claim_many([key])[key], fact("supported"), "sourced-review")
    with store._connection(write=True) as db:
        db.execute("INSERT INTO review_aliases VALUES (?, 'legacy')", (input_key(alias),))

    assert archive.rescore(store.path)["selected"] == 0
    report = archive.rescore(store.path, apply=True, all_reviewed=True)
    assert report["failed"] == report["bound"] == 0
    assert report["unbound_items"] == 3
    assert report["legacy"] == report["comments"]["verified"] == report["written"] == 2
    for item in (alias, current):
        assert saved_review(item.item_id, store=store).harm_composition.graded_at
    with store._connection() as db:
        assert db.execute("SELECT count(*) FROM item_reviews").fetchone()[0] == 0
        assert db.execute("SELECT count(*) FROM review_aliases").fetchone()[0] == 1
