from fastapi.testclient import TestClient

from conftest import seed_historical_result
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
    assert data.callbacks["102"].claim_excerpt == assertion
    assert data.callbacks["102"].relation == "opposing_verdicts"
    assert "201" not in data.callbacks and "202" not in data.callbacks
    post = saved_archive_post("100", store)
    assert post.review.harm.score == 0
    assert post.item.raw is None and not post.item.content_html
    with store._connection() as db:
        assert db.execute("SELECT * FROM results ORDER BY key").fetchall() == original


def test_recap_word_usage_counts_meaningful_terms_from_original_post_text():
    store = ReviewRegistry()
    first = trump(
        600, "The they this. They say ILLEGALS, dumocrats, radicals and Biden’s. "
        "He met with Starmer at the Golf Course and spoke about tariffs. biden https://example.org/illegals www.example.org/biden @radicals "
        "She has my Complete and Total Endorsement.",
        "2026-11-23T10:00:00Z",
    )
    second = trump(
        601, "THE the they this. Illegals and DUMOCRATS; radicals and Biden. "
        "We met Starmer by the Course, and starmer discussed TARIFFS. He has my Total and Complete Endorsement.",
        "2026-11-25T10:00:00Z",
    )
    outside_window = trump(602, "biden Biden ilLegals", "2026-08-01T10:00:00Z")
    link_only = trump(603, "https://example.org/illegals @Biden", "2026-11-26T10:00:00Z")
    unrelated = item(604, "other", text="dumocrats radicals illegals")
    comment = item(605, "realDonaldTrump", text="Biden radicals radicals")
    save(store, first, verdict="disputed")
    store.observe([observed_input(p) for p in (second, outside_window, link_only, unrelated)])
    store.observe([observed_input(comment, first)])

    usage = TestClient(create_app()).get("/editorial").json()["word_usage"]
    assert usage["text_posts"] == 2
    assert [(t["label"], t["count"]) for t in usage["terms"]] == [
        ("biden", 3), ("starmer", 3), ("dumocrats", 2), ("endorsement", 2), ("illegals", 2),
        ("radicals", 2), ("tariffs", 2),
    ]


def test_names_and_formal_signatures_never_enter_word_or_uppercase_frequencies():
    store = ReviewRegistry()
    posts = [
        "BIDEN and TARIFFS. THANK YOU FOR YOUR ATTENTION TO THIS MATTER! President DONALD J. TRUMP",
        "BIDEN and TARIFFS. THANK YOU FOR YOUR ATTENTION TO THIS MATTER! President DJT https://example.org/signature",
        "BIDEN and TARIFFS, according to Donald John Trump’s announcement. D. J. T.",
        "BIDEN and TARIFFS. Sincerely, Donald J. Trump, 47th President of the United States of America.",
        "BIDEN and TARIFFS. THANK YOU FOR YOUR ATTENTION TO THIS MATTER! @realDonaldTrump",
        "BIDEN and TARIFFS. https://example.org/Donald/BIDEN @Donald.FRAUD",
        "BIDEN and TARIFFS. THANK YOU FOR YOUR ATTENTION TO THIS MATTER!",
        "BIDEN and TARIFFS. SIGNED, #DONALDJTRUMP",
    ]
    for n, text in enumerate(posts):
        save(store, item(800 + n, text=text), score=0, verdict="supported")
    data = saved_editorial(store)
    assert {p.label: p.count for p in data.word_usage.terms} == {"biden": 8, "tariffs": 8}
    assert {p.label: p.count for p in data.weeks[0].uppercase_words} == {"BIDEN": 8, "TARIFFS": 8}
    assert saved_archive_post("800", store).item.content_text == posts[0]


def test_recap_examples_preserve_membership_and_count_normalized_mentions_once_per_post():
    store = ReviewRegistry()
    save(store, item(901, text="THE tax and taxes, AND THE TAX. The taxpayer asked about taxation."), verdict="supported", score=0)
    save(store, item(902, text="AND THE TAX, TAX and Harris. Harris spoke again."), verdict="disputed", score=50)
    unreviewed = item(903, text="The taxes will change. No taxes on this receipt.")
    store.observe([observed_input(unreviewed)], [unreviewed])
    other = item(904, text="Biden spoke to Harris about taxidermy.")
    save(store, other, verdict="unverifiable", score=0)

    data = saved_editorial(store)
    terms = {p.label: p for p in data.word_usage.terms}
    tax = terms["tax"]
    assert (tax.count, tax.post_count, set(tax.example_ids)) == (7, 3, {"901", "902", "903"})
    assert not ({"taxes", "taxpayer", "taxation", "taxidermy"} & terms.keys())
    assert "harris" in terms and "harri" not in terms
    caps = {p.label: p for p in data.weeks[0].uppercase_words}
    assert (caps["TAX"].count, caps["TAX"].post_count) == (3, 2)
    assert not ({"THE", "AND"} & caps.keys())
    assert data.examples["903"].reviewed is False
    assert all(data.examples[id].reviewed for id in ("901", "902", "904"))
    assert set(data.weeks[0].samples["scored"]) == {"901", "902", "904"}
    assert data.archive_stats.samples["disputed"] == ["902"]
    assert data.archive_stats.samples["unverifiable"] == ["904"]
    assert set(data.archive_stats.samples["median"]) == {"904"}


def test_archive_metrics_include_zero_and_scored_unsupported_claims_and_exclude_missing_reviews():
    store = ReviewRegistry()
    save(store, trump(721, "Jobs rose in July.", "2026-07-01T08:00:00Z"), score=0, verdict="supported")
    save(store, item(722), score=55, verdict="disputed")
    save(store, item(723), score=0, verdict="unverifiable")
    save(store, item(724), score=50, verdict="unverifiable", research="incomplete")
    save(store, item(725, "another"), score=95)
    save(store, item(726), parent=item(722), score=95)
    unseen = item(727)
    store.observe([observed_input(unseen)], [unseen])
    data = saved_editorial(store)
    stats = data.archive_stats
    assert (stats.observed_posts, stats.reviewed_posts, stats.scored_posts) == (5, 4, 4)
    assert (stats.harm_levels, stats.median_harm) == (
        {"none": 1, "low": 0, "medium": 1, "high": 0, "critical": 2}, 56.5)
    assert stats.claim_verdicts == {"supported": 1, "mixed": 0, "disputed": 1, "unverifiable": 2}
    assert (stats.posts_with_claims, stats.posts_with_disputed_claims) == (4, 1)
    assert (stats.posts_with_flagged_claims, stats.posts_with_unsupported_claims) == (3, 2)
    assert (stats.scored_unsupported_claims, stats.editorial_lie_claims) == (2, 1)
    assert stats.samples["flagged"] == ["724", "723", "722"]
    assert stats.samples["unsupported"] == ["724"]
    assert stats.samples["editorial_lie"] == ["723"]
    assert stats.claim_examples["unsupported"]["724"].points == 5
    assert stats.oldest_post.month == 7 and sum(w.observed for w in data.weeks) == 4


def test_archive_counts_overlapping_flags_once_per_post_and_samples_each_editorial_label():
    from app.review_models import FactReview
    from test_reader import SOURCE, fact_content

    store = ReviewRegistry()
    statements = [
        ("The terminal opened in May.", "disputed"),
        ("Two buildings were demolished.", "unverifiable"),
        ("The project cost $6 million.", "unverifiable"),
        ("The court ruled against the project.", "unverifiable"),
        ("The terminal serves three cities.", "mixed"),
    ]
    post = item(730, text=" ".join(text for text, _ in statements))
    body = observed_input(post)
    store.observe([body], [post])
    claims = [{"claim": text, "verdict": verdict, "explanation": "Fixture assessment.",
               "source_urls": [] if verdict == "unverifiable" else [SOURCE]} for text, verdict in statements]
    research = [{"claim_index": 2, "status": "inconclusive", "query": "Public records", "sources_reviewed": 1}]
    fact = FactReview(**fact_content(claims=claims, verdict="mixed"), model="fixture",
                      checked_at="2026-11-26T10:00:00Z", verification_method="web_sources", sources_checked=True,
                      claim_research=research, images_included=0, latency_ms=1)
    key = "fixture:730"
    seed_historical_result(store, store.claim_many([key])[key], fact, "sourced-review")
    store.remember(body, key)
    save(store, item(731), verdict="mixed", score=0)
    save(store, item(732), verdict="supported", score=0)

    stats = TestClient(create_app()).get("/editorial").json()["archive_stats"]
    assert stats["claim_verdicts"] == {"supported": 1, "disputed": 1, "mixed": 2, "unverifiable": 3}
    assert stats["posts_with_flagged_claims"] == 2
    assert stats["posts_with_disputed_claims"] == stats["posts_with_unsupported_claims"] == 1
    assert stats["scored_unsupported_claims"] == 3 and stats["editorial_lie_claims"] == 1
    assert stats["samples"]["flagged"] == ["731", "730"]
    for group in ("unverifiable", "unsupported", "editorial_lie"):
        assert stats["samples"][group] == ["730"]
    assert stats["claim_examples"] == {
        "unsupported": {"730": {"claim": statements[3][0], "claim_index": 3, "points": 10}},
        "editorial_lie": {"730": {"claim": statements[2][0], "claim_index": 2, "points": 20}},
    }


def test_joint_image_claim_does_not_count_plain_photo_description_in_factuality_stats():
    from app.review_models import FactReview
    from test_reader import SOURCE, detailed_harm, fact_content

    store = ReviewRegistry()
    post = item(738, text="The bridge cost $4 million.")
    post = type(post).model_validate({**post.model_dump(), "media_attachments": [{"type": "image", "url": "https://example.com/bridge.jpg"}]})
    body = observed_input(post)
    store.observe([body], [post])
    claims = [
        {"claim": text, "verdict": verdict, "explanation": "Fixture assessment.", "source_urls": [SOURCE]}
        for text, verdict in [("The image shows a bridge.", "supported"), ("The bridge cost $4 million.", "disputed"),
                              ("The sign reads “The bridge opened in 2018.”", "mixed")]]
    fact = FactReview(**fact_content(claims=claims, content_harm=detailed_harm(images=True, score=0)),
                      model="fixture", checked_at="2026-11-26T10:00:00Z", verification_method="web_sources",
                      sources_checked=True, images_included=1, latency_ms=1)
    key = "fixture:image:738"
    seed_historical_result(store, store.claim_many([key])[key], fact, "sourced-review")
    store.remember(body, key)
    stats = saved_editorial(store).archive_stats
    assert stats.posts_with_claims == stats.posts_with_disputed_claims == 1
    assert stats.claim_verdicts == {"supported": 0, "mixed": 1, "disputed": 1, "unverifiable": 0}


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
    assert data.callbacks["121"].claim_excerpt == "The election results were certified on Tuesday."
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
    assert data.callbacks["131"].claim_excerpt == earlier
    assert "132" not in data.callbacks


def test_saved_feed_filters_before_paging_and_includes_scored_unsupported_claims():
    store = ReviewRegistry()
    save(store, item(900), verdict="opinion")
    save(store, item(602), verdict="unverifiable", score=90, research="incomplete")
    save(store, item(601), verdict="unverifiable", score=0)
    save(store, item(600), verdict="satire", score=85)
    save(store, item(599), verdict="supported", score=14)
    save(store, item(500), verdict="disputed", score=65)
    save(store, item(499, "another_account"), verdict="disputed", score=80)
    api = TestClient(create_app())

    first = api.get("/editorial/feed?limit=1").json()
    risk = api.get("/editorial/posts/602").json()["review"]["harm_composition"]["claim_risks"]
    assert risk == [{"claim_index": 0, "points": 5, "editorial_label": "unsupported"}]
    assert [row["item"]["id"] for row in first["items"]] == ["602"]
    assert first["items"][0]["review"]["harm_composition"]["claim_risks"][0]["points"] == 5
    rest = api.get("/editorial/feed?max_id=" + first["next_cursor"]).json()
    assert [row["item"]["id"] for row in rest["items"]] == ["601", "599", "500"]
    assert rest["next_cursor"] is None
    high = api.get("/editorial/feed?filter=high_harm").json()
    assert [row["item"]["id"] for row in high["items"]] == ["602", "600", "500"]
    assert api.get("/editorial/feed?filter=other").status_code == 422


def test_claims_feed_distinguishes_visual_descriptions_from_assertions():
    from app.review_models import FactReview
    from test_reader import SOURCE, detailed_harm, fact_content

    store = ReviewRegistry()
    snapshots = [
        ("708", "", "The image depicts two officials next to an aircraft.", False),
        ("707", "", "The banner reads “APEC CHINA 2026 SHENZHEN IN ACTION”.", False),
        ("706", "https://example.com/photo", "The aircraft fuselage displays the US flag.", False),
        ("705", "The new aircraft", "The photograph shows the new aircraft on a runway.", False),
        ("704", "", "Howard Lutnick asserts that GDP was revised up from 3.4% to 4.3%.", True),
        ("703", "", "The headline states that the bridge was closed for two years.", True),
        ("702", "The new bridge cost $4 million.", "The bridge cost $4 million.", True),
        ("701", "This is a photo of a gold airplane model.", "The photo shows a gold airplane model.", False),
        ("700", "", "The new airport opened in 2024.", True),
    ]
    for post_id, text, claim, _ in snapshots:
        post = item(post_id).model_copy(update={"content_text": text})
        post = type(post).model_validate({
            **post.model_dump(),
            "media_attachments": [{"type": "image", "url": f"https://example.com/{post_id}.jpg"}],
        })
        body = observed_input(post)
        store.observe([body], [post])
        fact = FactReview(**fact_content(content_harm=detailed_harm(images=True, score=0), claims=[{
            "claim": claim, "verdict": "supported", "explanation": "Cached fixture.", "source_urls": [SOURCE],
        }]), model="fixture", checked_at="2026-11-26T10:00:00Z", verification_method="web_sources",
            sources_checked=True, images_included=1, latency_ms=1,
            screenshot_transcripts=[{
                "image_index": 0, "speaker": "@fixture", "text": claim + "\n[unclear]", "uncertain": True,
            }] if post_id == "700" else [])
        key = f"fixture:image:{post_id}"
        assert seed_historical_result(store, store.claim_many([key])[key], fact, "sourced-review")
        store.remember(body, key)

    api = TestClient(create_app())
    first = api.get("/editorial/feed?filter=claims&limit=2").json()
    assert [row["item"]["id"] for row in first["items"]] == ["704", "703"]
    second = api.get("/editorial/feed?filter=claims&max_id=" + first["next_cursor"]).json()
    assert [row["item"]["id"] for row in second["items"]] == ["702", "700"]
    for post_id, _, _, expected in snapshots:
        archive = api.get(f"/editorial/posts/{post_id}").json()
        assert archive["review"]["has_post_claim"] is expected
        assert archive["review"]["harm"]["score"] == 0
        fact = api.get(f"/reviews/{post_id}").json()
        assert fact["has_post_claim"] is expected
