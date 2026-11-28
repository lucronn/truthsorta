from fastapi.testclient import TestClient

from app.editorial import saved_archive_post, saved_editorial
from app.main import create_app
from app.review_registry import ReviewRegistry, observed_input
from test_rankings import item, save


def trump(post_id, text, timestamp):
    return item(post_id, text=text).model_copy(update={"created_at": timestamp})


def test_archive_recaps_keep_missing_scores_separate_and_preserve_public_records():
    store = ReviewRegistry()
    assertion = "The ECONOMY added 500 jobs in the spring. JOBS JOBS!"
    older = trump(100, assertion, "2026-11-20T11:00:00Z")
    newer = trump(101, assertion.lower(), "2026-11-22T15:00:00Z")
    latest = trump(102, assertion, "2026-11-23T11:00:00Z")
    missing = trump(103, "A post without a saved review.", "2026-11-30T22:00:00Z")
    save(store, older, verdict="supported", score=0)
    save(store, newer, verdict="disputed")
    save(store, latest, verdict="disputed")
    save(store, item(201, "outside", text=assertion), score=99)
    save(store, item(202, "realdonaldtrump", text=assertion), older, score=99)
    store.observe([observed_input(missing)], [missing])
    with store._connection() as db:
        original = db.execute("SELECT * FROM results ORDER BY key").fetchall()

    data = saved_editorial(store)
    assert len(data.weeks) == 8
    first, second, third = data.weeks[:3]
    assert (str(first.starts_on), first.observed, first.reviewed, first.average_harm) == (
        "2026-11-30", 1, 0, None
    )
    assert (second.observed, second.reviewed) == (1, 1)
    assert (third.observed, third.reviewed) == (2, 2)
    assert [(x.label, x.count) for x in third.themes] == [("Economy", 2)]
    assert [(x.label, x.count) for x in third.uppercase_words] == [("JOBS", 2)]
    assert data.callbacks["101"].post_id == data.callbacks["102"].post_id == "100"
    assert data.callbacks["102"].relation == "opposing_verdicts"
    assert "201" not in data.callbacks and "202" not in data.callbacks
    post = saved_archive_post("100", store)
    assert post.review.harm.score == 0
    assert post.item.raw is None and not post.item.content_html
    with store._connection() as db:
        assert db.execute("SELECT * FROM results ORDER BY key").fetchall() == original


def test_archive_routes_reject_changed_reviews_and_non_posts():
    store = ReviewRegistry()
    older = trump(110, "The Nasdaq advanced by 3.5% last Friday.", "2026-11-20T11:00:00Z")
    future = trump(111, "The Nasdaq advanced by 35% last Friday.", "2026-11-21T11:00:00Z")
    original = save(store, older, verdict="supported", metadata=False)
    save(store, future, verdict="disputed")
    save(store, item(112, "other"), older)
    with store._connection(write=True) as db:
        db.execute("DELETE FROM item_reviews WHERE item_id='110'")
    api = TestClient(create_app())
    assert api.get("/editorial/posts/110").json()["item"]["id"] == "110"
    assert api.get("/editorial/posts/112").status_code == 404
    assert not api.get("/editorial").json()["callbacks"]
    store.observe([original.model_copy(update={"text": "Edited since the saved review."})])
    assert api.get("/editorial/posts/110").status_code == 404


def test_archive_links_explicit_opposite_assertions_without_guessing_about_numbers():
    store = ReviewRegistry()
    save(store, trump(120, "The election results were certified on Tuesday.", "2026-11-20T11:00:00Z"))
    save(store, trump(121, "The election results were not certified on Tuesday.", "2026-11-21T11:00:00Z"))
    save(store, trump(122, "The election results were not certified on Wednesday.", "2026-11-22T11:00:00Z"))
    data = saved_editorial(store)
    assert data.callbacks["121"].post_id == "120"
    assert data.callbacks["121"].relation == "opposing_assertions"
    assert "122" not in data.callbacks


def test_similar_claims_link_with_a_distinct_label_and_keep_numeric_anchors():
    store = ReviewRegistry()
    earlier = "The Nasdaq composite index fell 15 percent during the third quarter of last year."
    related = "The Nasdaq composite index fell 15 percent during the third quarter of the previous year."
    changed_number = related.replace("15 percent", "25 percent")
    save(store, trump(130, earlier, "2026-11-20T11:00:00Z"))
    save(store, trump(131, related, "2026-11-21T11:00:00Z"))
    save(store, trump(132, changed_number, "2026-11-22T11:00:00Z"))
    data = saved_editorial(store)
    assert data.callbacks["131"].post_id == "130"
    assert data.callbacks["131"].relation == "related_claim"
    assert "132" not in data.callbacks


def test_saved_feed_filters_before_paging_and_includes_zero_and_unverified_claims():
    store = ReviewRegistry()
    save(store, item(900), verdict="opinion")
    save(store, item(601), verdict="unverifiable", score=0)
    save(store, item(600), verdict="satire", score=85)
    save(store, item(599), verdict="supported", score=14)
    save(store, item(500), verdict="disputed", score=65)
    save(store, item(499, "another_account"), verdict="disputed", score=80)
    api = TestClient(create_app())

    first = api.get("/editorial/feed?limit=1").json()
    assert [row["item"]["id"] for row in first["items"]] == ["601"]
    assert first["items"][0]["review"]["harm"]["score"] == 0
    rest = api.get("/editorial/feed?max_id=" + first["next_cursor"]).json()
    assert [row["item"]["id"] for row in rest["items"]] == ["599", "500"]
    assert rest["next_cursor"] is None
    high = api.get("/editorial/feed?filter=high_harm").json()
    assert [row["item"]["id"] for row in high["items"]] == ["600", "500"]
    assert api.get("/editorial/feed?filter=other").status_code == 422
