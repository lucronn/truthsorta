import asyncio
import json

import httpx
import pytest
from fastapi.testclient import TestClient

from app import main
from conftest import seed_historical_result
from app.models import PostItem
from app.rankings import Rankings, saved_rankings
from app.ranking_snapshot import RankingSnapshot
from app.review_models import FactReview
from app.review_registry import ReviewRegistry, observed_input
from test_api import install_relay
from test_reader import detailed_harm, fact_content, SOURCE


def item(id, author="realDonaldTrump", text=None, account_id=None):
    return PostItem(id=str(id), content_html="<p>ignored</p>", content_text=text or f"Claim {id} is wrong.",
                    created_at="2026-11-26T10:00:00Z", account={"acct": author, "id": account_id,
                    "display_name": author, "avatar": "https://example.com/avatar.png"}, raw={"private": "omit"})


def save(store, post, parent=None, score=12, verdict="disputed", metadata=True, category="harassment", research="inconclusive"):
    body = observed_input(post, parent)
    store.observe([body], [post] if metadata else None)
    harm = detailed_harm(post.content_text, score=score,
                         level=next(n for t, n in [(70,"critical"),(45,"high"),(25,"medium"),(10,"low"),(0,"none")] if score >= t))
    if harm["findings"]:
        harm["findings"][0]["category"] = category
        harm["categories"] = [category]
    sources = [SOURCE] if verdict in {"disputed", "mixed", "supported"} else []
    fact = FactReview(**fact_content(verdict=verdict, content_harm=harm,
        claims=[{"claim": post.content_text, "verdict": verdict, "explanation": "Fixture assessment.", "source_urls": sources}]),
        model="fixture", checked_at="2026-11-26T10:00:00Z", verification_method="web_sources",
        sources_checked=bool(sources), images_included=0, latency_ms=1,
        claim_research=[{"claim_index": 0, "status": research, "query": "Public records", "sources_reviewed": 1}]
        if verdict == "unverifiable" else [])
    key = "fixture:" + post.id
    assert seed_historical_result(store, store.claim_many([key])[key], fact, "sourced-review")
    store.remember(body, key)
    return body


def test_separate_rankings_exclude_unknown_changed_and_routine_and_grade_unverified():
    store = ReviewRegistry()
    p = item(100)
    save(store, p, score=0, verdict="mixed")
    save(store, item(101), score=80, verdict="unverifiable")
    save(store, item(102), score=0, verdict="disputed")
    save(store, item(103, "someone_else"), score=90)
    changed = save(store, item(104), score=95)
    store.observe([changed.model_copy(update={"text": "Edited content"})])
    store.observe([observed_input(item(105))])
    save(store, item(106), score=99, verdict="unverifiable", research="incomplete")
    save(store, item(201, "alice", account_id="a"), p, score=45)
    save(store, item(202, "alice", account_id="a"), p, score=75)
    save(store, item(203, "bob"), p, score=60, metadata=False)
    save(store, item(204, "routine", text="Thank you sir"), p, score=80)
    save(store, item(205, "benign"), p, score=0, verdict="supported")
    save(store, item(206, "outside"), item(999), score=99)
    save(store, item(207, "realDonaldTrump"), p, score=99)
    with store._connection() as db:
        before = db.execute("SELECT * FROM results ORDER BY key").fetchall()
    result = saved_rankings(store)
    assert [e.item.id for e in result.untruthful_posts] == ["101", "102", "100", "106"]
    assert result.harmful_posts[0].item.id == "101"
    assert [e.item.id for e in result.commenters] == ["202", "203"]
    assert result.commenters[0].harmful_comments == 2
    assert result.commenters[0].item.account.avatar and not result.commenters[1].avatar_available
    assert result.commenters[1].item.account.acct == "bob"
    assert result.coverage.posts_observed == 6 and result.coverage.posts_reviewed == 4
    assert result.coverage.excluded_reviews == 2
    assert result.coverage.harmful_commenters == 2
    assert [e.rank for e in result.commenters] == [1, 2]
    assert result.commenters[0].item.raw is None and not result.commenters[0].item.content_html
    with store._connection() as db:
        assert db.execute("SELECT * FROM results ORDER BY key").fetchall() == before
    assert saved_rankings(ReviewRegistry()).commenters == result.commenters


def test_top20_stable_ties_and_legacy_identity_dedup():
    store = ReviewRegistry()
    parent = item(1)
    save(store, parent)
    for id in range(30, 60):
        save(store, item(id))
    save(store, item(200, "ALICE"), parent, score=45, metadata=False)
    save(store, item(201, "alice", account_id="same"), parent, score=60)
    result = saved_rankings(store)
    assert len(result.harmful_posts) == len(result.untruthful_posts) == 20
    assert [e.item.id for e in result.harmful_posts] == [str(i) for i in range(59, 39, -1)]
    assert len(result.commenters) == 1 and result.commenters[0].harmful_comments == 2
    assert result.commenters_next_cursor is None


def test_ranked_commenters_page_through_tied_accounts_without_rebuilding(monkeypatch):
    store = ReviewRegistry()
    parent = item(1)
    save(store, parent)
    for number in range(100, 141):
        save(store, item(number, f"user{number}", account_id=str(number)), parent)
    save(store, item(200, "USER120"), parent, score=10, verdict="supported", metadata=False)

    api = TestClient(main.create_app())
    first = api.get("/rankings").json()
    assert len(first["commenters"]) == 20
    assert first["coverage"]["harmful_commenters"] == 41
    assert "_commenter_pages" not in first
    monkeypatch.setattr(main, "saved_rankings", lambda: pytest.fail("A page rebuilt the archive"))
    path = "/rankings/commenters"
    params = {"cursor": first["commenters_next_cursor"]}
    second = api.get(path, params=params).json()
    assert api.get(path, params=params).json() == second
    assert len(second["items"]) == 20
    assert second["items"][0]["harmful_comments"] == 2
    assert second["items"][0]["parent"]["id"] == parent.id
    assert second["items"][0]["item"]["raw"] is None
    last = api.get(path, params={"cursor": second["next_cursor"]}).json()
    assert len(last["items"]) == 1 and last["next_cursor"] is None
    rows = first["commenters"] + second["items"] + last["items"]
    assert [row["rank"] for row in rows] == list(range(1, 42))
    assert [row["item"]["id"] for row in rows] == [str(i) for i in range(140, 99, -1)]
    assert api.get(path).status_code == 422
    assert api.get(path, params={"cursor": "bogus"}).status_code == 422


def test_ranked_commenter_cursors_survive_refresh_and_detect_reordering(monkeypatch):
    store = ReviewRegistry()
    parent = item(1)
    save(store, parent)
    for number in range(100, 121):
        save(store, item(number, f"user{number}"), parent)

    async def build():
        return saved_rankings(store)

    hall = RankingSnapshot(build)
    monkeypatch.setattr(main, "RankingSnapshot", lambda _: hall)
    api = TestClient(main.create_app())

    def refresh():
        hall.updated_at -= 10
        return api.get("/rankings?refresh=true").json()["commenters_next_cursor"]

    initial = refresh()
    save(store, item(99, "last"), parent)
    assert refresh() == initial
    path = "/rankings/commenters"
    params = {"cursor": initial}
    page = api.get(path, params=params).json()
    assert [row["item"]["id"] for row in page["items"]] == ["100", "99"]

    save(store, item(121, "first"), parent, score=85)
    reordered = refresh()
    assert reordered != initial
    assert api.get(path, params=params).json() == page
    assert refresh() == reordered
    stale = api.get(path, params=params)
    assert stale.status_code == 409 and stale.json()["detail"]["code"] == "rankings_changed"
    assert api.get(path, params={"cursor": reordered}).json()["items"][0]["item"]["id"] == "101"


def test_combined_full_scale_ranks_stronger_saved_evidence_above_newer_post():
    store = ReviewRegistry()
    save(store, item(100), score=55)
    save(store, item(101), score=40)
    rows = saved_rankings(store).harmful_posts
    assert [(row.item.id, row.review.harm.score) for row in rows] == [("100", 70), ("101", 64)]
    assert [row.review.content_harm.score for row in rows] == [55, 40]
    assert all(row.review.fact_check.cached for row in rows)


def test_model_maxima_without_visual_evidence_use_risk_then_highest_numeric_id():
    store = ReviewRegistry()
    for post_id, verdict in [(18, "disputed"), (19, "disputed"), (100, "supported")]:
        save(store, item(post_id), score=100, verdict=verdict)
    rows = saved_rankings(store).harmful_posts
    assert [row.review.harm.score for row in rows] == [77, 77, 76]
    assert [row.item.id for row in rows] == ["19", "18", "100"]
    assert rows[0].factuality_points == rows[1].factuality_points > rows[2].factuality_points


def test_commenter_badges_use_saved_patterns_without_changing_highest_reply_order():
    store = ReviewRegistry()
    first, second, third = [item(id) for id in (1, 2, 3)]
    store.observe([observed_input(post) for post in (first, second, third)])

    save(store, item(400, "repeat", account_id="r"), first, score=60, verdict="supported")
    save(store, item(401, "repeat"), second, score=25, verdict="supported", metadata=False)
    save(store, item(402, "repeat", account_id="r"), third, score=40, verdict="supported")
    save(store, item(403, "repeat", account_id="r"), third, score=40, verdict="supported")
    save(store, item(404, "repeat", account_id="r"), second, score=40, verdict="supported")

    save(store, item(300, "claim"), first, score=60, verdict="supported")
    save(store, item(301, "claim"), second, verdict="disputed")
    save(store, item(302, "claim"), second, verdict="disputed")

    save(store, item(200, "minor"), first, score=60, verdict="supported")
    for id in range(201, 204):
        save(store, item(id, "minor"), first, verdict="supported")
    save(store, item(204, "minor", text="Thank you sir"), first, verdict="unverifiable")
    store.observe([observed_input(item(205, "minor"), first)])

    save(store, item(100, "target"), first, score=60, verdict="unverifiable")
    save(store, item(101, "target"), first, score=45, verdict="unverifiable")
    save(store, item(102, "target"), first, score=35, verdict="unverifiable")

    save(store, item(90, "other"), first, score=50, verdict="unverifiable", category="self_harm")

    rows = saved_rankings(store).commenters
    assert [row.item.id for row in rows] == ["100", "90", "400", "300", "200"]
    assert [row.review.harm.score for row in rows] == [59, 56, 56, 56, 56]
    assert [row.harmful_comments for row in rows] == [3, 1, 5, 3, 4]
    assert [(row.commenter_pattern.kind, row.commenter_pattern.count) for row in rows if row.commenter_pattern] == [
        ("targeted_abuse", 3), ("recurring_harm", 3), ("claim_driven", 2), ("lower_harm_replies", 3),
    ]
    assert rows[1].commenter_pattern is None


def test_metadata_backfill_is_matching_and_does_not_change_reviews():
    store = ReviewRegistry()
    p = item(1)
    save(store, p, metadata=False)
    assert not saved_rankings(store).harmful_posts[0].avatar_available
    assert store.backfill_display([p.model_copy(update={"content_text": "different"}), item(2)]) == 0
    assert store.backfill_display([p.model_copy(update={"account": item(1, "spoof").account})]) == 0
    assert store.backfill_display([p.model_copy(update={"created_at": "2020-01-01T00:00:00Z"})]) == 0
    assert store.backfill_display([p]) == 1
    older = p.model_copy(update={"account": p.account.model_copy(update={"avatar": None})})
    assert store.backfill_display([older]) == 1
    ranked = saved_rankings(store).harmful_posts[0]
    assert ranked.item.account.avatar == p.account.avatar
    assert ranked.item.raw is None


def test_alias_only_and_invalid_result_accounted_for():
    store = ReviewRegistry()
    save(store, item(1))
    save(store, item(2))
    with store._connection(write=True) as db:
        db.execute("DELETE FROM item_reviews WHERE item_id='1'")
        db.execute("UPDATE results SET payload='{}' WHERE key='fixture:2'")
    result = saved_rankings(store)
    assert [e.item.id for e in result.harmful_posts] == ["1"]
    assert result.coverage.excluded_reviews == 1


def test_slow_ranking_refresh_is_shared_and_keeps_the_last_complete_list_readable():
    async def exercise():
        started, release = asyncio.Event(), asyncio.Event()
        builds = 0

        async def build():
            nonlocal builds
            builds += 1
            started.set()
            await release.wait()
            if builds == 3:
                raise ValueError("invalid snapshot")
            return Rankings(generated_at=str(builds))

        snapshots = RankingSnapshot(build)
        first = asyncio.create_task(snapshots.read())
        await started.wait()
        second = asyncio.create_task(snapshots.read())
        await asyncio.sleep(0)
        release.set()
        assert await first is await second
        assert builds == 1
        snapshots.updated_at -= 10
        started.clear()
        release.clear()
        update = asyncio.create_task(snapshots.read(refresh=True))
        await started.wait()
        assert (await asyncio.wait_for(snapshots.read(), 1)).generated_at == "1"
        release.set()
        assert (await update).generated_at == "2"
        assert builds == 2
        snapshots.updated_at -= 10
        with pytest.raises(ValueError):
            await snapshots.read(refresh=True)
        assert (await snapshots.read()).generated_at == "2"

    asyncio.run(exercise())


def test_rankings_endpoint_and_relay(monkeypatch):
    api = TestClient(main.create_app())
    empty = api.get("/rankings")
    assert empty.status_code == 200 and empty.json()["commenters"] == []
    calls = []
    def handler(request):
        calls.append(request)
        if request.url.path == "/rankings/commenters":
            return httpx.Response(200, json={"items": [], "next_cursor": None})
        return httpx.Response(200, json=empty.json())
    install_relay(monkeypatch, handler)
    from app.settings import get_settings
    get_settings.cache_clear()
    relay = TestClient(main.create_app())
    assert relay.get("/rankings").json()["harmful_posts"] == []
    assert len(calls) == 1 and calls[0].url.path == "/rankings"
    params = {"cursor": "f" * 64}
    assert relay.get("/rankings/commenters", params=params).json() == {"items": [], "next_cursor": None}
    assert calls[1].url.params["cursor"] == params["cursor"]


def test_editorial_quote_correction_preserves_raw_review_and_changes_rankings(monkeypatch):
    import hashlib
    from app import review_corrections
    from app.review import compose_saved_review, review_item, saved_review

    store = ReviewRegistry()
    parent = item(901)
    quoted = item(902, "fixture_commenter", text='“I committed a violent act,” the post joked. This criticizes the speaker.')
    body = save(store, quoted, parent, score=75, verdict="unverifiable")
    raw = store.lookup(body)[1].value
    digest = hashlib.sha256(quoted.content_text.encode()).hexdigest()
    monkeypatch.setitem(review_corrections._QUOTED_CRITICISM, quoted.id, digest)

    for result in (saved_review(quoted.id, store=store), review_item(body)):
        assert result.harm.score == 0 and result.disposition == "hide"
        assert result.fact_check.verdict == "opinion" and not result.fact_check.claims
        assert "quoted dialogue" in result.fact_check.summary and not result.christlike.signals
    assert store.lookup(body)[1].value == raw and raw.content_harm.score == 75
    assert not saved_rankings(store).commenters

    revised = body.model_copy(update={"text": "Revised text for a separate review."})
    result = compose_saved_review(revised, raw, persist_grade=False)
    assert result.content_harm.score == 60 and result.harm.score == 63 and not result.has_scored_evidence
    assert result.disposition == "hide"


def test_quoted_allegation_and_authored_threat_use_distinct_saved_scores():
    from app.editorial import saved_archive_post, saved_editorial, saved_editorial_feed

    store = ReviewRegistry()
    quoted = item(710, text="“Jail the judge,” the mayor said. I reject those words.")
    threat = item(709, text="Jail the judge. We should punish her for deciding the case.")
    parent = item(701)
    save(store, parent, score=0, verdict="supported")
    save(store, threat, score=75, verdict="supported", category="incitement")
    save(store, item(720, "reader", text=threat.content_text), parent, score=75, verdict="supported", category="incitement")
    for post, reply_to in [(quoted, None), (item(721, "another_reader", text=quoted.content_text), parent)]:
        request = save(store, post, reply_to, score=75, verdict="supported", category="incitement")
        fact = store.lookup(request)[1].value.model_dump(mode="json")
        fact["content_harm"]["findings"][0]["excerpt"] = "Jail the judge"
        with store._connection(write=True) as db:
            db.execute("UPDATE results SET payload=? WHERE key=?", (FactReview(**fact).model_dump_json(), "fixture:" + post.id))
    with store._connection() as db:
        before = list(db.execute("SELECT * FROM results ORDER BY key"))
    archive = saved_archive_post(quoted.id, store).review
    assert archive.publishable and archive.harm.score < 80
    assert archive.has_scored_evidence is False and not archive.christlike.signals
    assert saved_archive_post(threat.id, store).review.has_scored_evidence is True
    assert [row.item.id for row in saved_editorial_feed("high_harm", 5, store=store).items] == [threat.id]
    rankings = saved_rankings(store)
    assert [row.item.id for row in rankings.harmful_posts] == [threat.id]
    assert [row.item.id for row in rankings.commenters] == ["720"]
    week = next(w for w in saved_editorial(store).weeks if w.observed)
    assert (week.reviewed, week.scored) == (3, 2)
    assert week.average_harm == round(saved_archive_post(threat.id, store).review.harm.score / 2, 1)
    with store._connection() as db:
        assert list(db.execute("SELECT * FROM results ORDER BY key")) == before
