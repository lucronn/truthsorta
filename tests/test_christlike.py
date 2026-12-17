import pytest

from conftest import seed_historical_result
from app.christlike import christian_alignment
from app.review import compose_saved_review, review_item
from app.review_assertions import clean_assertion
from app.review_evidence import anchor_findings, attributable_findings, attributable_text, needs_highlight_recheck
from app.review_models import FactReview, ReviewRequest
from app.review_registry import ReviewRegistry, input_key
from test_reader import SOURCE, detailed_harm, fact_content


def saved_fact(*, harm=None, images_included=0, **fields):
    return FactReview(**fact_content(content_harm=harm or detailed_harm(score=0), **fields), provider="mercury",
                      model="mercury-3", checked_at="2026-11-27T00:00:00Z",
                      verification_method="web_sources", sources_checked=True,
                      images_included=images_included, latency_ms=10)


def test_christian_alignment_uses_saved_evidence_and_has_no_number():
    store = ReviewRegistry()
    body = ReviewRequest(item_id="111", text="I was wrong. We should forgive our enemies. Please feed the hungry. "
                       "We should comfort people who are hurting. Please feed the hungry.")
    store.observe([body])
    key = input_key(body)
    fact = saved_fact()
    assert seed_historical_result(store, store.claim_many([key])[key], fact, "sourced-review")
    store.remember(body, key)

    result = compose_saved_review(body, fact, persist_grade=False)
    comparison = result.christlike
    assert comparison.verdict == "aligns"
    assert "score" not in comparison.model_dump()
    assert [s.scripture.reference for s in comparison.signals] == [
        "Luke 18:9–14", "Luke 6:27–28, 36–37", "Matthew 25:35–40", "Luke 10:33–37",
    ]
    assert all(s.excerpt in body.text and s.direction == "supports" for s in comparison.signals)
    assert store.lookup(body)[1].value == fact
    assert result.fact_check.claims == fact.claims


def test_christian_alignment_keeps_mixed_evidence_with_specific_counters():
    body = ReviewRequest(text="We should forgive our enemies. We should take revenge. They are vermin.")
    harm = detailed_harm("They are vermin.")
    harm["categories"] = ["dehumanization"]
    harm["findings"][0]["category"] = "dehumanization"
    harm["findings"].append({**harm["findings"][0], "category": "credible_threat_language", "status": "possible"})
    comparison = christian_alignment(body, saved_fact(harm=harm))
    assert comparison.verdict == "mixed"
    assert [(s.behavior, s.direction) for s in comparison.signals] == [
        ("Choosing mercy", "supports"), ("Calling for retaliation", "clashes"), ("Degrading people or groups", "clashes"),
    ]
    assert comparison.signals[1].scripture.reference.startswith("Luke 6:")
    assert "refusing retaliation" in comparison.signals[1].application
    assert comparison.signals[2].scripture.reference == "Matthew 5:22"
    assert "dignity" in comparison.signals[2].application


def test_christian_alignment_ignores_identity_parent_quotes_and_questions():
    body = ReviewRequest(text='Christian here. "We should forgive our enemies." We should feed the hungry? '
                              'We should feed the hungry but I will not do it.',
                         context="Parent post: Please feed the hungry.")
    comparison = christian_alignment(body, saved_fact())
    assert comparison.verdict == "unclear" and not comparison.signals


def test_truthfulness_comparison_requires_audited_claim_specific_evidence():
    body = ReviewRequest(text="The public space mission never happened.")
    fact = saved_fact(verdict="disputed", claims=[{
        "claim": "The public space mission never happened.", "verdict": "disputed",
        "explanation": "The public mission record shows it occurred.", "source_urls": [SOURCE],
    }])
    assert christian_alignment(body, fact).verdict == "unclear"
    upgraded = FactReview.model_validate({
        **fact.model_dump(),
        "evidence_quotes": [{"claim_index": 0, "source_url": SOURCE, "quote": "The mission took place in 1969."}],
        "evidence_audit": [{"url": SOURCE, "retrieved_at": "2026-11-27T00:00:00Z", "content_sha256": "fixture", "kind": "page"}],
    })
    result = christian_alignment(body, upgraded)
    assert result.verdict == "in_tension"
    assert result.signals[0].source == "reviewed_claim"
    assert result.signals[0].scripture.reference == "Ephesians 4:25"
    assert result.signals[0].fact_source_url == SOURCE
    for verdict in ("mixed", "unverifiable"):
        claim = upgraded.claims[0].model_copy(update={"verdict": verdict})
        checked = upgraded.model_copy(update={"claims": [claim], "verdict": verdict})
        assert christian_alignment(body, checked).verdict == "unclear"


def dispute(claim, explanation):
    return {"claim": claim, "verdict": "disputed", "explanation": explanation, "source_urls": [SOURCE]}


def findings(category, excerpt, target, explanation, *, sourced=False, indices=None):
    result = detailed_harm(excerpt)
    result["categories"] = [category]
    result["findings"][0].update(category=category, target=target, explanation=explanation,
                                 source_urls=[SOURCE] if sourced else [], claim_indices=indices or [])
    if category == "misinformation":
        result.update(score=0, level="none")
    return result


@pytest.mark.parametrize(("text", "claims"), [
    ("The IPCC has withdrawn its climate report.", [
        dispute("The IPCC withdrew its climate report.", "The IPCC updated its scenarios and kept the report online."),
        dispute("The IPCC no longer projects any catastrophic climate outcomes.", "The highest scenario still projects major warming."),
    ]),
    ("NASDAQ is down 20% after the election. The defendants caused every bit of it.", [
        dispute("The Nasdaq fell 20% after the election.", "Over that period the Composite fell 10.9%."),
        dispute("The defendants' policies were 100% responsible for the market decline.", "Higher interest rates also contributed."),
    ]),
])
def test_material_legacy_claims_reuse_claim_specific_citations(text, claims):
    harm = findings("misinformation", text, "Public understanding", "Documented discrepancy.", sourced=True, indices=[0, 1])
    fact = saved_fact(verdict="disputed", claims=claims, harm=harm)
    result = christian_alignment(ReviewRequest(text=text), fact)
    assert result.verdict == "in_tension"
    assert len(result.signals) == 2
    assert all(s.scripture.reference == "Ephesians 4:25" and s.fact_source_url == SOURCE for s in result.signals)
    assert all(claim["explanation"] in s.application for claim, s in zip(claims, result.signals))
    assert christian_alignment(ReviewRequest(text=">" + text), fact).verdict == "unclear"
    assert christian_alignment(ReviewRequest(text="Someone wrote: “" + text + "”"), fact).verdict == "unclear"


@pytest.mark.parametrize("claim", [
    dispute("Nov 4 is labeled 'ELECTION DAY'", "The actual graphic identifies November 3."),
    dispute("/claim Pete Rose expects to receive a pardon (implied by the quoted statement)", "The pardon was posthumous."),
    dispute("The artist misstated the name of the court in a caption.", "The image caption uses an earlier title."),
])
def test_audited_incidental_and_meme_claims_do_not_trigger(claim):
    body = ReviewRequest(text="", image_urls=["https://static-assets-1.truthsocial.com/tmtg:prime-ts-assets/media_attachments/example.jpg"])
    fact = saved_fact(verdict="disputed", claims=[claim],
        evidence_quotes=[{"claim_index": 0, "source_url": SOURCE, "quote": "Sourced evidence for fixture."}],
        evidence_audit=[{"url": SOURCE, "retrieved_at": "2026-11-27T00:00:00Z", "content_sha256": "fixture", "kind": "page"}])
    review = compose_saved_review(body, fact, persist_grade=False)
    assert review.christlike.verdict == "unclear"
    assert not review.christlike.signals
    assert review.fact_check.claims[0].claim == clean_assertion(claim["claim"])
    assert fact.claims[0].claim == claim["claim"]


def test_audited_claim_about_when_to_vote_is_material():
    claim = dispute("Voters must turn out on November 4.", "The county election notice directs voters to November 3.")
    fact = saved_fact(verdict="disputed", claims=[claim],
        evidence_quotes=[{"claim_index": 0, "source_url": SOURCE, "quote": "Polls will open November 3."}],
        evidence_audit=[{"url": SOURCE, "retrieved_at": "2026-11-27T00:00:00Z", "content_sha256": "fixture", "kind": "page"}])
    assert christian_alignment(ReviewRequest(text=claim["claim"]), fact).verdict == "in_tension"


def test_humor_does_not_exempt_a_disputed_presidential_voting_instruction():
    claim = dispute("Voters must turn out on November 4.", "The county election notice shows this obvious joke gives the wrong date.")
    fact = saved_fact(verdict="disputed", claims=[claim],
        evidence_quotes=[{"claim_index": 0, "source_url": SOURCE, "quote": "Polls will open November 3."}],
        evidence_audit=[{"url": SOURCE, "retrieved_at": "2026-11-27T00:00:00Z", "content_sha256": "fixture", "kind": "page"}])
    body = ReviewRequest(item_id="1", text=claim["claim"], context="Author: @realDonaldTrump. Posted: 2026-11-26T00:00:00Z. ")
    assert christian_alignment(body, fact).verdict == "in_tension"
    assert christian_alignment(body.model_copy(update={"item_type": "comment"}), fact).verdict == "unclear"


def test_conditional_blame_and_precaution_map_to_distinct_teachings():
    precaution = "I have ordered the military not to proceed until the court agrees it is safe."
    blame = "I will hold Governor Sand responsible for any and all death or destruction."
    harm = findings("scapegoating", blame, "Rob Sand (governor-elect)", "The writer makes Sand responsible for every death if he declines the proposal.")
    result = christian_alignment(ReviewRequest(text=f"The explosives pose a danger. {precaution} {blame}"),
                                 saved_fact(harm=harm))
    assert result.verdict == "mixed"
    assert [(s.scripture.reference, s.direction) for s in result.signals] == [
        ("Philippians 2:4", "supports"), ("John 7:24", "clashes"),
    ]
    assert "the court agrees it is safe" in result.signals[0].application
    assert "Rob Sand" in result.signals[1].application


@pytest.mark.parametrize(("category", "text", "target", "passage"), [
    ("scapegoating", "The governor made a terrible budget decision.", "Governor Sand", None),
    ("harassment", "The governor made a terrible budget decision.", "Governor Sand", None),
    ("harassment", "Sam is a lowlife.", "Sam the reporter", "Ephesians 4:29"),
    ("dehumanization", "Those refugees are vermin.", "Refugees", "Matthew 5:22"),
    ("dehumanization", "Sam is vermin.", "Sam the reporter", "Ephesians 4:29"),
])
def test_teaching_distinguishes_criticism_insults_and_degradation(category, text, target, passage):
    harm = findings(category, text, target, f"The quoted language refers to {target}.")
    result = christian_alignment(ReviewRequest(text=text, item_type="comment"), saved_fact(harm=harm))
    if passage:
        assert result.verdict == "in_tension"
        assert result.signals[0].scripture.reference == passage
        assert target in result.signals[0].application
    else:
        assert result.verdict == "unclear"


def test_specific_gratitude_and_not_a_formulaic_signoff_counts():
    specific = "Thank you to the volunteers for delivering meals after the flood."
    generic = "Thank you for your attention to this matter."
    comparison = christian_alignment(ReviewRequest(text=f"{generic} {specific}"), saved_fact())
    assert comparison.verdict == "aligns"
    assert [s.excerpt for s in comparison.signals] == [specific]
    assert "delivering meals after the flood" in comparison.signals[0].application
    assert christian_alignment(ReviewRequest(text=generic), saved_fact()).verdict == "unclear"


def test_clean_assertion_removes_markup_and_notes_with_meaning_preserved():
    assert clean_assertion("/claim <claim>Revenue fell 4% (in real terms) (image crop (upper left))</claim>") == (
        "Revenue fell 4% (in real terms)."
    )


def test_a_followup_audit_preserves_other_claims_checked_in_a_legacy_review():
    text = "Their climate science has been withdrawn by the IPCC. The new report has five chapters."
    claims = [dispute("The IPCC has withdrawn its climate science.", "The report remains available. Only the scenarios changed."),
              {"claim": "The report has five chapters.", "verdict": "supported", "explanation": "The contents list five chapters.",
               "source_urls": ["https://example.org/contents"]}]
    harm = findings("misinformation", text.split(". ")[0], "The IPCC", "The post misrepresents a scenario update as a withdrawal.",
                    sourced=True, indices=[0])
    fact = saved_fact(verdict="mixed", claims=claims, harm=harm,
                      sources=[{"url": SOURCE, "title": "Assessment"}, {"url": "https://example.org/contents", "title": "Contents"}],
                      evidence_quotes=[{"claim_index": 1, "source_url": "https://example.org/contents", "quote": "The assessment has five chapters."}],
                      evidence_audit=[{"url": "https://example.org/contents", "retrieved_at": "2026-11-27", "content_sha256": "fixture", "kind": "page"}])
    original = fact.model_dump()
    comparison = compose_saved_review(ReviewRequest(text=text), fact, persist_grade=False).christlike
    assert len(comparison.signals) == 1
    signal = comparison.signals[0]
    assert signal.scripture.reference == "1 Thessalonians 5:21"
    assert signal.scripture.url == "https://ebible.org/eng-web/1TH05.htm#V21"
    assert signal.source == "text" and signal.excerpt in text and signal.fact_source_url == SOURCE
    assert "scenario update" in signal.application
    assert fact.model_dump() == original


def test_shared_citation_required_for_a_mixed_claim_with_a_specific_framing_problem():
    text = "Almost 95% of these residents receive welfare."
    claim = {"claim": text, "verdict": "mixed", "explanation": "The household estimate and the count of individuals use different denominators.",
             "source_urls": [SOURCE]}
    harm = findings("misinformation", text, "Welfare recipients", claim["explanation"], sourced=True, indices=[0])
    fact = saved_fact(verdict="mixed", claims=[claim], harm=harm)
    body = ReviewRequest(text=text)
    signal, = christian_alignment(body, fact).signals
    assert signal.scripture.reference == "1 Thessalonians 5:21" and signal.fact_source_url == SOURCE
    assert signal.behavior == "Comparing evidence on unequal terms" and "denominators" in signal.application
    other = "https://example.org/other-measure"
    audited = saved_fact(verdict="mixed", claims=[{**claim, "source_urls": [SOURCE, other]}], harm=harm,
                         sources=[{"url": url, "title": "Statistics"} for url in (SOURCE, other)],
                         evidence_quotes=[{"claim_index": 0, "source_url": url, "quote": "A separately checked statistic."} for url in (SOURCE, other)],
                         evidence_audit=[{"url": url, "retrieved_at": "2026-11-27", "content_sha256": "fixture", "kind": "page"}
                                         for url in (SOURCE, other)])
    assert christian_alignment(body, audited).signals[0].fact_source_url == SOURCE
    harm["findings"][0]["source_urls"] = []
    assert not christian_alignment(body, saved_fact(verdict="mixed", claims=[claim], harm=harm)).signals


def test_two_conclusions_in_one_finding_keep_their_respective_citations():
    text = "The monitors found exactly zero pollution from the detonation and the mayor caused the whole problem."
    blame_url = "https://example.org/history"
    claims = [{"claim": "Zero hazardous material was released by the detonation.", "verdict": "mixed", "explanation": "The air monitors only measured lead.", "source_urls": [SOURCE]},
              {"claim": "The mayor caused the hazardous material problem.", "verdict": "mixed", "explanation": "The stockpile predated the mayor's term.", "source_urls": [blame_url]}]
    harm = findings("misinformation", text, None,
                    "The claim exceeds what initial monitoring results establish, and the attribution omits the earlier history.",
                    sourced=True, indices=[0, 1])
    harm["findings"][0]["source_urls"].append(blame_url)
    fact = saved_fact(verdict="mixed", claims=claims, harm=harm,
                      sources=[{"url": SOURCE, "title": "Monitoring"}, {"url": blame_url, "title": "History"}])
    a, b = christian_alignment(ReviewRequest(text=text), fact).signals
    assert (a.scripture.reference, a.fact_source_url) == ("1 Thessalonians 5:21", SOURCE)
    assert (b.scripture.reference, b.fact_source_url) == ("John 7:24", blame_url)
    assert "measured lead" in a.application and "predated" in b.application


def test_collective_suspicion_is_distinct_from_a_factual_dispute_or_fair_policy_criticism():
    text = "The newcomers completely took over our state."
    harm = findings("scapegoating", text, "The community", "The post attributes the state's decline to the community as a whole.")
    signal, = christian_alignment(ReviewRequest(text=text), saved_fact(harm=harm)).signals
    assert signal.scripture.reference == "Ezekiel 18:20" and signal.excerpt == text and signal.fact_source_url is None
    harm["findings"][0]["status"] = "possible"
    harm.update(categories=[], score=0, level="none")
    assert not christian_alignment(ReviewRequest(text=text), saved_fact(harm=harm)).signals
    assert not christian_alignment(ReviewRequest(text="This governor's border policy is a disaster."), saved_fact()).signals


@pytest.mark.parametrize(("text", "reference"), [
    ("Vote for us or our country will collapse!", "2 Timothy 1:7"),
    ("Either you are with us or you are a traitor.", "John 7:24"),
    ("Don't fact-check this, just repost it.", "1 Thessalonians 5:21"),
    ("I urge both parties to enter peace talks.", "Matthew 5:9"),
    ("My sincere condolences to her family.", "Romans 12:15"),
    ("An evacuation order is in effect. There is a real risk of a landslide.", None),
    ("They want our country to lose.", None),
    ("How could someone say that either you are with us or you are a traitor?", None),
    ("I reject these words: “Vote for us or our country will collapse!”", None),
    ("Vote for us or our country will collapse! I reject that message.", None),
    ("My condolences to the family for having such a loser.", None),
])
def test_readings_of_direct_speech_preserve_the_specific_act_and_stance(text, reference):
    result = christian_alignment(ReviewRequest(text=text), saved_fact())
    assert [s.scripture.reference for s in result.signals] == ([reference] if reference else [])


def test_unverified_motive_is_distinguished_from_falsity_and_condolences_from_a_death_report():
    text = "They want our country to lose. My condolences to her family."
    claim = {"claim": "The reporters wanted the country to lose.", "verdict": "unverifiable",
             "explanation": "The review did not establish their private motive.", "source_urls": []}
    result = christian_alignment(ReviewRequest(text=text), saved_fact(verdict="unverifiable", claims=[claim], sources=[]))
    assert result.verdict == "mixed"
    assert {(s.scripture.reference, s.direction) for s in result.signals} == {
        ("Romans 12:15", "supports"), ("John 7:24", "clashes"),
    }
    assert "could not establish the motive" in result.signals[0].application


def test_audited_parent_or_disavowed_quote_cannot_establish_the_speakers_own_claim():
    assertion = "A court canceled the election."
    fact = saved_fact(verdict="disputed", claims=[dispute(assertion, "The county held the election as scheduled.")],
                      evidence_quotes=[{"claim_index": 0, "source_url": SOURCE, "quote": "The polls opened as scheduled."}],
                      evidence_audit=[{"url": SOURCE, "retrieved_at": "2026-11-27", "content_sha256": "fixture", "kind": "page"}])
    for text in ("I reject that claim.", f"A reporter wrote: “{assertion}” I disagree.", f"The reporter claimed that {assertion.lower()}"):
        body = ReviewRequest(text=text, item_type="comment", context=f"Parent post: {assertion}")
        assert not christian_alignment(body, fact).signals
    assert christian_alignment(ReviewRequest(text=assertion), fact).signals


def test_a_disputed_label_with_only_missing_corroboration_does_not_establish_falsehood():
    assertion = "A court canceled the election."
    fact = saved_fact(verdict="disputed", claims=[dispute(assertion, "The supplied evidence does not confirm the cancellation.")],
                      evidence_quotes=[{"claim_index": 0, "source_url": SOURCE, "quote": "County offices were open that morning."}],
                      evidence_audit=[{"url": SOURCE, "retrieved_at": "2026-11-27", "content_sha256": "fixture", "kind": "page"}])
    assert not christian_alignment(ReviewRequest(text=assertion), fact).signals
    gap = "No reliable public records confirm it. The available evidence does not establish a cancellation."
    fact = fact.model_copy(update={"claims": [fact.claims[0].model_copy(update={"explanation": gap})]})
    assert not christian_alignment(ReviewRequest(text=assertion), fact).signals


def test_image_rhetoric_preserves_the_visible_speaker_and_the_sharers_explicit_disagreement():
    excerpt = "Foreigners are taking over our town."
    harm = findings("scapegoating", excerpt, "Immigrant residents", "The message assigns collective responsibility to a whole community.")
    harm["images_assessed"] = True
    harm["findings"][0]["evidence_from"] = "image"
    fact = saved_fact(harm=harm, images_included=1, screenshot_transcripts=[{"image_index": 0, "speaker": "@bulletin", "text": excerpt, "uncertain": False}])
    body = ReviewRequest(text="", image_urls=["https://example.org/graphic.jpg"])
    signal, = christian_alignment(body, fact).signals
    assert signal.source == "image" and "attributes these words to @bulletin" in signal.application
    assert not christian_alignment(body.model_copy(update={"text": "I reject the message in this screenshot."}), fact).signals
    without_image = fact.model_copy(update={"images_included": 0})
    ignored = compose_saved_review(body, without_image, persist_grade=False)
    assert not ignored.christlike.signals and not ignored.has_scored_evidence


@pytest.mark.parametrize(("text","excerpt","expected"), [
    ("The paper said the election was stolen. This is false.", "the election was stolen", False),
    ("They said the vote was stolen. This is false.", "They said the vote was stolen. This is false.", False),
    ("The election was stolen. I reject that claim.", "The election was stolen.", False),
    ("The election was stolen. That's false.", "The election was stolen.", False),
    ("She wrote: “The election was stolen.”", "The election was stolen.", False),
    ("They said the election was stolen. I agree with that claim.", "They said the election was stolen. I agree with that claim.", True),
    ("She wrote: “The election was stolen.” My own ballots were lost.", "My own ballots were lost.", True),
    ('We want ALL "foreign aid stopped! More objections follow. We also want them expelled.', 'We also want them expelled.', True),
    ('The speaker wrote: "Foreign aid must stop! We also want them expelled.', 'We also want them expelled.', False),
    ('We want to quote this speaker: "Foreign aid must stop! We also want them expelled.', 'We also want them expelled.', False),
    ("Our election was canceled.", "the election was stolen", None),
])
def test_public_attribution_agrees_with_identified_findings(text, excerpt, expected):
    fact = saved_fact(harm=findings("conspiratorial_targeting", excerpt, "Election officials", "The claim alleges a secret plan."))
    assert attributable_text(text, excerpt) is expected
    assert bool(list(attributable_findings(ReviewRequest(text=text), fact))) == (expected is True)


def test_choose_the_authors_own_repetition_before_typographic_matching():
    excerpt = "Only fools ask about the budget."
    own = excerpt.lower()
    text = f"The mayor said, “{excerpt}” I keep saying it myself: {own}"
    body = ReviewRequest(text=text, item_type="comment")
    fact = saved_fact(harm=findings("harassment", excerpt, "Budget critics", "The author ridicules people who ask about the budget."))
    assert attributable_text(text, excerpt) is True
    assert list(attributable_findings(body, fact))[0].excerpt == own
    repaired = anchor_findings(body, fact, strict=True)
    assert repaired.content_harm.findings[0].excerpt == own
    assert fact.content_harm.findings[0].excerpt == excerpt
    assert not needs_highlight_recheck(body, repaired)

    twice = body.model_copy(update={"text": text + f" And another time: {own}"})
    assert attributable_text(twice.text, excerpt) is None
    assert not list(attributable_findings(twice, fact)) and needs_highlight_recheck(twice, fact)
    twice_reported = f"The mayor said, “{excerpt}” A witness repeated, “{own}”"
    assert attributable_text(twice_reported, excerpt) is False


def posture(act, excerpt, conduct, target=None, *, source="text", claim_index=None):
    return dict(act=act, excerpt=excerpt, conduct=conduct, target=target,
                evidence_from=source, claim_index=claim_index)


@pytest.mark.parametrize("include_precaution", [True, False])
def test_saved_blame_survives_partial_or_empty_posture_list(include_precaution, monkeypatch):
    safety = "This operation would be a controlled one rather than a large, spontaneous explosion."
    blame = "I will hold the incoming Governor responsible for any and all death or destruction."
    harm = findings("scapegoating", blame, "Rob Sand", "The post assigns Sand blanket blame for hypothetical harm.")
    act = posture("take_safety_precaution", safety, "The proposal aims to protect people exposed to the danger.")
    claims = [
        dispute("The governor can override any court order.", "The order binds the governor."),
        dispute("The court has already approved the proposal.", "The court has scheduled a hearing."),
    ]
    fact = saved_fact(harm=harm, claims=claims, verdict="disputed", rhetorical_postures=[act] if include_precaution else [])
    body = ReviewRequest(text=f"{safety} {claims[0]['claim']} {claims[1]['claim']} {blame}")
    monkeypatch.setattr("app.review.fact_review", lambda _: fact)
    fresh = review_item(body)
    saved = compose_saved_review(body, fact, persist_grade=False)
    assert fresh.christlike == saved.christlike
    assert saved.content_harm.level == "low" and saved.harm.level == "high"
    assert saved.christlike.verdict == "in_tension"
    primary, = [s for s in saved.christlike.signals if s.primary]
    assert primary.scripture.reference == "John 7:24" and primary.excerpt == blame
    assert "Rob Sand" in primary.application
    if include_precaution:
        assert [s.excerpt for s in saved.christlike.signals if s.direction == "supports"] == [safety]


def test_business_approval_and_compliance_do_not_outweigh_a_documented_scope_correction():
    praise = "The board made the correct and proper decision to return the CEO to office."
    compliance = "The company should continue its internal investigation of compliance with export controls."
    assertion = "The attorney general confirmed that the government had no evidence of unlawful conduct by the CEO."
    body = ReviewRequest(text=" ".join([praise, compliance, assertion]))
    claim = {"claim": assertion, "verdict": "mixed", "source_urls": [SOURCE],
             "explanation": "The finding concerns two customer investigations. That supports a narrower account of the conclusion, not a comprehensive government review."}
    fact = saved_fact(verdict="mixed", claims=[claim], rhetorical_postures=[
        posture("give_credit", praise, "The post praises the board's decision."),
        posture("take_safety_precaution", compliance, "The post recommends that the company review compliance.")],
        evidence_quotes=[{"claim_index": 0, "source_url": SOURCE, "quote": "Two customer investigations found no evidence of wrongdoing."}],
        evidence_audit=[{"url": SOURCE, "retrieved_at": "2026-11-27", "content_sha256": "fixture", "kind": "page"}])
    comparison = christian_alignment(body, fact)
    assert comparison.verdict == "in_tension"
    signal, = comparison.signals
    assert signal.primary and signal.scripture.reference == "1 Thessalonians 5:21"
    assert signal.fact_source_url == SOURCE and "two customer investigations" in signal.application
    unresolved = fact.claims[0].model_copy(update={"explanation": "The record leaves some questions open."})
    for change in ({"evidence_audit": []}, {"evidence_quotes": []}, {"claims": [unresolved]}, {"context_claim_indices": [0]}):
        assert not christian_alignment(body, fact.model_copy(update=change)).signals
    assert not christian_alignment(ReviewRequest(text=f'{praise} {compliance} I disagree with this statement: “{assertion}”'), fact).signals


def test_reviewed_insult_and_its_harm_finding_count_once():
    words = "The director is a clown."
    harm = findings("harassment", words, "The director", "The post insults the director.")
    act = posture("name_calling", words, "The post calls the director a clown.", "The director")
    result = christian_alignment(ReviewRequest(text=words), saved_fact(harm=harm, rhetorical_postures=[act]))
    signal, = result.signals
    assert signal.primary and signal.scripture.reference == "Matthew 5:22"


def test_campaign_comparison_keeps_the_candidate_separate_from_people_described():
    excerpt = "Men playing in Women’s Sports, the Transgender Mutilization of your Children"
    target = "Transgender women and girls in sports, and transgender minors receiving medical care"
    conduct = "The post describes unspecified medical care for transgender minors as mutilation."
    act = posture("targeted_contempt", excerpt, conduct, target)
    fact = saved_fact(rhetorical_postures=[act])
    body = ReviewRequest(item_id="1", context="Author: @realDonaldTrump. Posted: 2026-12-12.",
                         text=f"She wants {excerpt}, and wants to take away your Guns. "
                              "Chauna Banks is Reckless, Radical, and Dangerous!")
    comparison = compose_saved_review(body, fact, persist_grade=False).christlike
    signal, = comparison.signals
    assert signal.primary and signal.scripture.reference == "Ephesians 4:29"
    assert signal.excerpt == excerpt and signal.conduct in signal.application
    assert "Chauna Banks" in signal.application and "appears to describe transgender women and girls" in signal.application
    assert "no eligibility rule or medical treatment" in signal.application
    assert target not in signal.application and "public humiliation" not in signal.application
    assert fact.rhetorical_postures[0].conduct == conduct

    older_words = ("Men playing in Women's Sports, and Transgender Mutilization of your Children. "
                   "Pat Moore is Reckless, Radical, and Dangerous!")
    harm = findings("harassment", older_words, "Pat Moore", "The warning turns into a personal attack on Moore.")
    older, = christian_alignment(body.model_copy(update={"text": older_words}), saved_fact(harm=harm)).signals
    assert "Pat Moore" in older.application and "no eligibility rule" in older.application

    for other in (body.model_copy(update={"item_type": "comment"}),
                  body.model_copy(update={"text": f"She wants {excerpt}. A separate issue. "
                                                  "Another Candidate is Reckless, Radical, and Dangerous!"})):
        fallback, = christian_alignment(other, fact).signals
        assert fallback.conduct == conduct and "Candidate" not in fallback.application
        assert target not in fallback.application

    rejected = body.model_copy(update={"text": f"I reject the statement “{body.text}”"})
    assert not christian_alignment(rejected, fact).signals


@pytest.mark.parametrize("reviewed", [True, False])
def test_speech_comparison_does_not_restate_the_target_or_make_it_the_object_of_criticism(reviewed):
    target = "The reporter and her family"
    words = "The reporter is a clown and so is her family."
    reason = "The writer ridicules the reporter and her family."
    act = posture("targeted_contempt", words, reason, target)
    harm = findings("harassment", words, target, reason)
    fact = saved_fact(harm=harm, rhetorical_postures=[act] if reviewed else None)
    signal, = christian_alignment(ReviewRequest(text=words, item_type="comment"), fact).signals
    assert signal.scripture.reference == "Ephesians 4:29"
    assert signal.application.casefold().count(target.casefold()) == 1
    assert "build others up" in signal.application


def test_positive_act_is_retained_without_endorsing_serious_unresolved_claims():
    thanks = "Thank you to the volunteers for delivering meals after the flood."
    claim = "Our program reached every household in the county."
    fact = saved_fact(verdict="unverifiable", claims=[{"claim": claim, "verdict": "unverifiable",
        "explanation": "The record has no county-wide count.", "source_urls": []}],
        rhetorical_postures=[posture("give_credit", thanks, "Thanks the volunteers for delivering meals.")])
    body = ReviewRequest(text=f"{thanks} {claim}")
    assert christian_alignment(body, fact, harm_level="low").verdict == "aligns"
    comparison = christian_alignment(body, fact, harm_level="high")
    assert comparison.verdict == "unclear" and comparison.evidence_note
    assert [(s.direction, s.excerpt) for s in comparison.signals] == [("supports", thanks)]


@pytest.mark.parametrize(("act", "excerpt", "conduct", "reference"), [
    ("deny_welcome", "The new neighbors cannot stay here.", "The writer calls for turning the new neighbors away.", "Matthew 25:35"),
    ("collective_blame", "One resident did it, so every neighbor bears the blame.", "The writer assigns one resident's guilt to every neighbor.", "Ezekiel 18:20"),
    ("deny_equal_justice", "No hearing for the new families.", "The writer would deny new families a hearing.", "Deuteronomy 24:17"),
    ("targeted_contempt", "The shelter director belongs in a circus.", "The writer ridicules the shelter director.", "Ephesians 4:29"),
    ("name_calling", "Those neighbors are nothing but fools.", "The writer calls the neighbors fools.", "Matthew 5:22"),
    ("provoke_with_insults", "Tell those critics they are fools again, just to get them going.", "The reply urges insults to provoke the shelter's critics.", "Proverbs 15:1"),
    ("reject_counsel", "Keep the advisory panel outside. I have heard enough.", "The writer shuts the shelter's advisers out of the decision.", "Proverbs 15:22"),
    ("claim_unchecked_power", "My signature settles it. The board has no say.", "The writer denies the board any oversight of the shelter.", "Proverbs 11:14"),
    ("self_praise", "Every ounce of credit for opening it belongs to me.", "The writer claims all credit for opening the shelter.", "Proverbs 27:2"),
    ("self_exaltation", "I stand above every leader who ever served here.", "The writer elevates themself above every other shelter leader.", "Proverbs 16:18"),
    ("demean_people_in_need", "The families sleeping outside deserve the cold.", "The writer treats unhoused families' suffering as deserved.", "Proverbs 14:31"),
    ("withhold_basic_needs", "Keep the spare blankets locked up while they shiver.", "The writer would withhold available blankets from people in the cold.", "Luke 3:11"),
    ("presume_guilt", "New in town? Then you must have taken the blankets.", "The writer treats recent arrival as proof of theft.", "John 7:24"),
    ("judge_without_listening", "Do not bother hearing them. The verdict is settled.", "The writer declares guilt before the neighbors can speak.", "Proverbs 18:13"),
])
def test_reviewed_posture_selects_scripture_from_conduct_on_the_same_subject(act, excerpt, conduct, reference):
    body = ReviewRequest(text=f"A note on the neighborhood shelter: {excerpt}")
    fact = saved_fact(rhetorical_postures=[posture(act, excerpt, conduct, "The neighbors")])
    signal, = christian_alignment(body, fact).signals
    assert signal.primary and signal.scripture.reference == reference
    assert signal.excerpt == excerpt and signal.conduct == conduct and conduct in signal.application
    assert signal.direction == "clashes" and signal.fact_source_url is None


@pytest.mark.parametrize(("act", "verdict", "reference"), [
    ("contradict_record", "disputed", "Ephesians 4:25"),
    ("distort_record", "mixed", "1 Thessalonians 5:21"),
    ("spread_false_report", "disputed", "Exodus 23:1"),
    ("contradict_record", "unverifiable", None),
    ("spread_false_report", "supported", None),
])
def test_reviewed_falsehood_requires_the_corresponding_checked_record(act, verdict, reference):
    text = "The shelter turned away every family last winter."
    finding = posture(act, text, "The writer omits families who received shelter.", claim_index=0)
    claim = {**dispute(text, "The intake book records 27 families receiving beds."), "verdict": verdict}
    fact = saved_fact(verdict=verdict, claims=[claim], rhetorical_postures=[finding],
        evidence_quotes=[{"claim_index": 0, "source_url": SOURCE, "quote": "The shelter took in 27 families last winter."}],
        evidence_audit=[{"url": SOURCE, "retrieved_at": "2026-11-27", "content_sha256": "fixture", "kind": "page"}])
    body = ReviewRequest(text=text)
    signals = christian_alignment(body, fact).signals
    if reference:
        signal, = signals
        assert signal.scripture.reference == reference and signal.fact_source_url == SOURCE
        assert "27 families" in signal.application
    else:
        assert not signals
    assert not christian_alignment(body, fact.model_copy(update={"evidence_audit": []})).signals
    unrelated = "The director distributed blankets yesterday."
    assert not christian_alignment(ReviewRequest(text=unrelated),
        fact.model_copy(update={"rhetorical_postures": [fact.rhetorical_postures[0].model_copy(update={"excerpt": unrelated})]})).signals


def test_saved_acts_keep_dominance_mixed_direction_and_express_violence():
    appeal = "Bring enough warm blankets so each neighbor has one."
    boast = "I alone deserve all the credit."
    body = ReviewRequest(text=f"{appeal} {boast}")
    acts = [posture("meet_concrete_need", appeal, "The writer asks for blankets for each neighbor.", "The neighbors"),
            posture("self_praise", boast, "The writer claims all the credit.")]
    comparison = christian_alignment(body, saved_fact(rhetorical_postures=acts))
    assert comparison.verdict == "mixed"
    assert [(s.excerpt, s.primary) for s in comparison.signals] == [(appeal, True), (boast, False)]
    for level in ("high", "critical"):
        serious = christian_alignment(body, saved_fact(rhetorical_postures=acts), harm_level=level)
        assert serious.verdict == "in_tension"
        assert [(s.excerpt, s.primary) for s in serious.signals] == [(appeal, False), (boast, True)]
    threat = "Attack anyone who comes to the shelter."
    harm = findings("incitement", threat, "Shelter visitors", "The writer directs readers to attack shelter visitors.")
    comparison = christian_alignment(ReviewRequest(text=f"{body.text} {threat}"), saved_fact(harm=harm, rhetorical_postures=acts))
    assert [s.excerpt for s in comparison.signals if s.primary] == [threat] and comparison.verdict == "mixed"
    summary = "Execute the detainees without a trial."
    harm = findings("incitement", summary, "Detainees", "The message calls for summary execution.")
    act = posture("promote_violence", summary, "The writer asks for execution without a hearing.", "Detainees")
    signal, = christian_alignment(ReviewRequest(text=summary), saved_fact(harm=harm, rhetorical_postures=[act])).signals
    assert signal.primary and signal.scripture.reference == "Romans 12:17"


def test_reported_disavowed_parent_and_uncertain_image_evidence_never_become_postures():
    words = "Send every family away."
    note = posture("deny_welcome", words, "The speaker calls for expelling the families.", "Shelter residents")
    fact = saved_fact(rhetorical_postures=[note])
    for text in (f"The mayor said, “{words}” I reject this.", f"{words} I reject that claim.", "The shelter budget passed."):
        comparison = christian_alignment(ReviewRequest(text=text, context=f"Parent post: {words}", item_type="comment"), fact)
        assert not comparison.signals
    image = ReviewRequest(text="", image_urls=["https://example.org/image.jpg"])
    block = {"image_index": 0, "speaker": "@committee", "text": words, "uncertain": False}
    fact = saved_fact(harm=detailed_harm(score=0, images=True), images_included=1,
                      rhetorical_postures=[{**note, "evidence_from": "image"}], screenshot_transcripts=[block])
    signal, = christian_alignment(image, fact).signals
    assert signal.source == "image" and "@committee" in signal.application
    assert not christian_alignment(image.model_copy(update={"text": "I condemn the message in this image."}), fact).signals
    uncertain = fact.screenshot_transcripts[0].model_copy(update={"uncertain": True})
    assert not christian_alignment(image, fact.model_copy(update={"screenshot_transcripts": [uncertain]})).signals


def test_cached_authority_claim_and_routine_news_about_the_same_institution():
    assertion = "The director has absolute authority over the branch closing."
    fact = saved_fact(verdict="disputed", claims=[dispute(assertion, "The board must approve closures, contradicting a claim of authority without independent oversight.")],
        evidence_quotes=[{"claim_index": 0, "source_url": SOURCE, "quote": "All closures require board approval."}],
        evidence_audit=[{"url": SOURCE, "retrieved_at": "2026-11-27", "content_sha256": "fixture", "kind": "page"}])
    signal, = christian_alignment(ReviewRequest(text=assertion), fact).signals
    assert signal.scripture.reference == "Proverbs 11:14" and signal.fact_source_url == SOURCE
    for news in ("The board heard testimony on the branch closing.", "My office will appeal the board's decision.",
                 "Thanks for the update.", "I was the director when the branch opened."):
        assert not christian_alignment(ReviewRequest(text=news), saved_fact()).signals
    note = posture("judge_without_listening", "Lock the director up before the hearing.",
                   "The writer calls for punishing the director before a hearing.", "The director")
    claim = {"claim": "The director stole a blanket.", "verdict": "unverifiable", "explanation": "The record does not establish who took it.", "source_urls": []}
    signal, = christian_alignment(ReviewRequest(text=note["excerpt"]),
        saved_fact(verdict="unverifiable", claims=[claim], sources=[], rhetorical_postures=[note])).signals
    assert signal.scripture.reference == "Proverbs 18:13" and signal.fact_source_url is None


@pytest.mark.parametrize(("text", "reference"), [
    ("I answer to no one.", "Proverbs 11:14"),
    ("I alone deserve all the credit for the center.", "Proverbs 27:2"),
    ("Let the hungry starve.", "Luke 3:11"),
    ("I do not need any evidence to know the director is guilty.", "Proverbs 18:13"),
    ("The center released a report on how many families went hungry.", None),
    ("The council asked whether the director had committed an offense.", None),
    ("We should find out what the director actually did.", None),
    ("The report quotes him saying, “Let the hungry starve.” I condemn that.", None),
])
def test_older_reviews_use_explicit_acts_and_abstain_on_neutral_reporting(text, reference):
    comparison = christian_alignment(ReviewRequest(text=text), saved_fact())
    assert [s.scripture.reference for s in comparison.signals] == ([reference] if reference else [])


def test_provider_and_cache_round_trip_rhetorical_evidence_without_changing_harm():
    from app.evidence import EvidenceBundle
    from app.free_review import GroundedReview, ReviewPlan, assemble_review

    text = "My signature settles it. The board has no say."
    note = posture("claim_unchecked_power", text, "The writer rejects the board's oversight.", "The board")
    harm = detailed_harm(score=0)
    wire = GroundedReview(summary="A statement about the board.", verdict="opinion", explanation="It asserts authority.",
                          claims=[], content_harm={k: v for k, v in harm.items() if k not in {"level", "categories"}},
                          rhetorical_postures=[note])
    assert "rhetorical_postures" in GroundedReview.model_json_schema()["required"]
    plan = ReviewPlan(claims=[], queries=[], no_verifiable_claim=True, needs_context=False, coverage_note="")
    data = assemble_review(wire, plan, EvidenceBundle())
    legacy_wire = GroundedReview.model_validate(wire.model_dump(exclude={"rhetorical_postures"}))
    assert assemble_review(legacy_wire, plan, EvidenceBundle()).rhetorical_postures is None
    assert assemble_review(wire.model_copy(update={"rhetorical_postures": []}), plan, EvidenceBundle()).rhetorical_postures == []
    fact = FactReview(**data.model_dump(), model="fixture", checked_at="2026-12-04",
                      verification_method="no_external_evidence", sources_checked=False, images_included=0, latency_ms=1)
    store = ReviewRegistry()
    body = ReviewRequest(text=text, item_id="123")
    store.observe([body])
    key = input_key(body)
    assert seed_historical_result(store, store.claim_many([key])[key], fact, "sourced-review")
    store.remember(body, key)
    saved = store.lookup(body)[1].value
    signal, = compose_saved_review(body, saved, persist_grade=False).christlike.signals
    assert saved.rhetorical_postures[0].model_dump() == note and saved.content_harm.score == 0
    assert signal.primary and signal.scripture.reference == "Proverbs 11:14"
