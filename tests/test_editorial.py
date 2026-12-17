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
    assert first.stats.observed_posts == 1 and first.stats.scored_posts == 0
    assert first.stats.median_harm is first.stats.average_harm is None
    assert not first.stats.posts_with_claims and first.stats.samples == {"observed": ["103"]}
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


def test_word_usage_ranks_by_distinct_posts_before_limiting_and_retains_its_own_examples():
    store = ReviewRegistry()
    frequent = "obama clinton pelosi schumer congress senate welfare trade deficit fraud iran nato "
    texts = ["Biden Harris China", "Harris Biden China China", "Other", "Other", frequent * 4]
    posts = [item(850 + index, text=text) for index, text in enumerate(texts)]
    store.observe([observed_input(post) for post in posts], posts)
    data = saved_editorial(store)
    usage = data.word_usage
    assert len(usage.terms) == len(usage.by_posts) == 12
    assert {term.label for term in usage.terms} == set(frequent.split())
    assert [(term.label, term.post_count, term.count) for term in usage.by_posts[:3]] == [
        ("china", 2, 3), ("biden", 2, 2), ("harris", 2, 2),
    ]
    assert usage.by_posts[0].example_ids == ["851", "850"]
    assert "850" not in usage.example_ids and "850" in data.examples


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
        {"none": 1, "low": 0, "medium": 1, "high": 1, "critical": 1}, 46)
    assert stats.high_harm_posts == 2
    assert stats.samples["high_harm"] == ["724", "722"]
    assert stats.claim_verdicts == {"supported": 1, "mixed": 0, "disputed": 1, "unverifiable": 2}
    assert (stats.posts_with_claims, stats.posts_with_disputed_claims) == (4, 1)
    assert (stats.posts_with_flagged_claims, stats.posts_with_unsupported_claims) == (3, 2)
    assert (stats.scored_unsupported_claims, stats.editorial_lie_claims) == (2, 1)
    assert stats.samples["flagged"] == ["724", "723", "722"]
    assert stats.samples["unsupported"] == ["724"]
    assert stats.samples["editorial_lie"] == ["723"]
    assert stats.claim_examples["unsupported"]["724"].points == 5
    assert stats.oldest_post.month == 7 and sum(w.observed for w in data.weeks) == 4
    week = data.weeks[0]
    assert week.stats.high_harm_posts == 2
    assert week.stats.claim_verdicts == {"supported": 0, "mixed": 0, "disputed": 1, "unverifiable": 2}
    scores = [saved_archive_post(post_id, store).review.harm.score for post_id in ("722", "723", "724")]
    assert week.average_harm == week.stats.average_harm == round(sum(scores) / 3, 1)
    assert stats.average_harm == round(sum(scores) / 4, 1)
    assert week.stats.median_harm == sorted(scores)[1]


def test_weekly_stats_split_at_utc_monday_and_include_period_specific_examples():
    store = ReviewRegistry()
    save(store, trump(750, "The council approved the school expansion.", "2026-11-23T00:59:59+01:00"),
         score=0, verdict="supported")
    for n in range(4):
        save(store, trump(751 + n, f"The tax bill passed by {n + 1} votes.", f"2026-11-22T19:00:0{n}-05:00"),
             score=0, verdict="supported")

    data = saved_editorial(store)
    current, previous, empty = data.weeks[:3]
    assert str(current.starts_on) == "2026-11-23"
    assert current.stats.oldest_post.isoformat() == "2026-11-23T00:00:00+00:00"
    assert previous.stats.newest_post.isoformat() == "2026-11-22T23:59:59+00:00"
    assert previous.stats.average_harm == previous.stats.median_harm == 0
    assert previous.stats.samples["supported"] == ["750"]
    assert current.stats.samples["supported"] == data.archive_stats.samples["supported"] == ["754", "753", "752"]
    assert set(current.stats.claim_examples["supported"]) == {"754", "753", "752"}
    assert empty.stats.oldest_post is empty.stats.newest_post is empty.stats.median_harm is None
    for week in data.weeks:
        stats = week.stats
        assert (week.observed, week.reviewed, week.scored) == (
            stats.observed_posts, stats.reviewed_posts, stats.scored_posts)
        assert week.average_harm == stats.average_harm
        for ids in stats.samples.values():
            assert len(ids) <= 3
            assert all(post_id in data.examples for post_id in ids)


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

    response = TestClient(create_app()).get("/editorial").json()
    stats = response["archive_stats"]
    assert response["weeks"][0]["stats"] == stats
    assert stats["claim_verdicts"] == {"supported": 1, "disputed": 1, "mixed": 2, "unverifiable": 3}
    assert stats["posts_with_flagged_claims"] == 2
    assert stats["posts_with_disputed_claims"] == stats["posts_with_unsupported_claims"] == 1
    assert stats["scored_unsupported_claims"] == 3 and stats["editorial_lie_claims"] == 1
    assert stats["samples"]["flagged"] == ["731", "730"]
    for group in ("unverifiable", "unsupported", "editorial_lie"):
        assert stats["samples"][group] == ["730"]
    assert stats["claim_examples"] == {
        "supported": {"732": {"claim": "Claim 732 is wrong.", "claim_index": 0, "points": None}},
        "disputed": {"730": {"claim": statements[0][0], "claim_index": 0, "points": None}},
        "mixed": {
            "731": {"claim": "Claim 731 is wrong.", "claim_index": 0, "points": None},
            "730": {"claim": statements[4][0], "claim_index": 4, "points": None},
        },
        "unsupported": {"730": {"claim": statements[3][0], "claim_index": 3, "points": 10}},
        "editorial_lie": {"730": {"claim": statements[2][0], "claim_index": 2, "points": 20}},
    }


def test_claim_stats_skip_background_details_and_open_the_substantive_assertion():
    from app.review_models import FactReview
    from test_reader import SOURCE, detailed_harm, fact_content

    store = ReviewRegistry()
    save(store, item(740, text='Trump said, “The sky is blue.”'), verdict="supported", score=0)
    save(store, item(741, text="Trump said he's bringing a murder victim's family to the United States for the funeral."),
         verdict="supported", score=0)
    save(store, item(742, text="Trump says the sky is blue."), verdict="unverifiable", score=0)
    statements = [
        "Trump says he helped bring Jacky Liang’s family to the United States.",
        "Trump says Jacky Liang’s family had just arrived in the United States.",
        "Trump says Jacky Liang’s family plans to attend his funeral on Friday.",
        "The State Department approved a visa exception for the family.",
        "The court sentenced the defendant to 18 months.",
    ]
    post = item(743, text=" ".join(statements))
    body = observed_input(post)
    store.observe([body], [post])
    claims = [{"claim": text, "verdict": "disputed" if i == 4 else "supported",
               "source_urls": [SOURCE], "explanation": "Fixture assessment."}
              for i, text in enumerate(statements)]
    fact = FactReview(**fact_content(claims=claims, verdict="mixed", content_harm=detailed_harm(score=0)),
                      model="fixture", checked_at="2026-11-26T10:00:00Z", verification_method="web_sources",
                      sources_checked=True, images_included=0, latency_ms=1)
    key = "fixture:743"
    seed_historical_result(store, store.claim_many([key])[key], fact, "sourced-review")
    store.remember(body, key)

    data = saved_editorial(store)
    stats = data.archive_stats
    assert data.weeks[0].stats == stats
    assert stats.reviewed_posts == 4
    assert stats.posts_with_claims == stats.posts_with_flagged_claims == 1
    assert stats.claim_verdicts == {"supported": 1, "mixed": 0, "disputed": 1, "unverifiable": 0}
    assert stats.samples["claims"] == stats.samples["supported"] == ["743"]
    assert stats.claim_examples["supported"]["743"].claim == statements[3]
    assert stats.claim_examples["supported"]["743"].claim_index == 3
    assert stats.claim_examples["disputed"]["743"].claim_index == 4
    assert len(saved_archive_post("743", store).review.fact_check.claims) == len(statements)


def test_background_screen_preserves_public_actions_and_context():
    from app.claim_context import is_background_detail

    assert is_background_detail("Trump said he is bringing the family of a murder victim to the U.S. for the funeral.")
    assert is_background_detail("The president offered his condolences to the victim’s family.")
    assert not is_background_detail("The court ordered that his family attend the funeral.")
    assert not is_background_detail("Trump says he brought the family to the United States at taxpayers’ expense.")
    assert not is_background_detail("Trump said the sky is blue because his administration cut pollution by half.")


def test_campaign_details_do_not_fill_claims_pages_or_add_unsupported_risk():
    store = ReviewRegistry()
    save(store, item(803, text="The candidate is a small business owner."), verdict="supported", score=0)
    save(store, item(802, text="The candidate served in the Navy."), verdict="unverifiable", score=0)
    save(store, item(801, text="The candidate voted to cut taxes."), verdict="supported", score=0)
    save(store, item(800, text="The candidate was charged with election fraud."), verdict="disputed", score=0)
    api = TestClient(create_app())
    for post_id in (802, 803):
        review = api.get(f"/editorial/posts/{post_id}").json()["review"]
        assert review["fact_check"]["context_claim_indices"] == [0]
        assert review["fact_check"]["verdict"] == review["fact_check_status"] == "no_verifiable_claim"
        assert not review["has_post_claim"] and review["harm_composition"]["factuality_risk"] == 0
    page = api.get("/editorial/feed?filter=claims&limit=1").json()
    assert [r["item"]["id"] for r in page["items"]] == ["801"]
    assert page["next_cursor"] == "801"
    assert saved_editorial(store).archive_stats.posts_with_claims == 2


def test_reviewed_context_tracks_exact_post_and_order_but_never_depends_on_verdict():
    import json
    from app.claim_context import context_key
    from app.review import compose_saved_review
    from test_harm_composition import fact

    store = ReviewRegistry()
    text = "The mayor attended a reception. The project cost $8 million."
    body = observed_input(item(749, text=text))
    original = fact("mixed", ["supported", "disputed"])
    for c, sentence in zip(original.claims, ["The mayor attended a reception.", "The project cost $8 million."]):
        c.claim = sentence
    original.content_harm.findings = []
    key = context_key(body, [c.claim for c in original.claims])
    assert "context_claim_indices" not in original.model_dump()
    before = compose_saved_review(body, original, grade_store=store)
    assert before.fact_check.verdict == "mixed"
    store.path.with_suffix(".claim-context.json").write_text(json.dumps({key: [0]}))
    after = compose_saved_review(body, original, grade_store=store)
    assert after.fact_check.verdict == "disputed"
    assert after.fact_check.claims[0].source_urls == original.claims[0].source_urls
    assert after.harm_composition.claim_indices == [1]
    assert not after.harm_composition.cached
    assert not original.context_claim_indices
    original.claims[0].verdict = "unverifiable"
    updated = compose_saved_review(body, original, grade_store=store)
    assert updated.fact_check.context_claim_indices == [0] and not updated.harm_composition.claim_risks
    edited = body.model_copy(update={"text": "The mayor charged taxpayers for the reception."})
    assert not compose_saved_review(edited, original, grade_store=store).fact_check.context_claim_indices
    original.claims.reverse()
    assert not compose_saved_review(body, original, grade_store=store).fact_check.context_claim_indices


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
