import json
from pathlib import Path
import runpy

import pytest

from conftest import seed_historical_result
from app.errors import ServiceError
from app.parse import html_to_text
from app.review import saved_review
from app.review_evidence import anchor_findings, clean_review_input
from app.review_models import FactReview, ReviewRequest
from app.review_registry import ReviewRegistry, input_key
from app.text import anchored_evidence_ranges, clean_text, unique_evidence_range
from test_reader import detailed_harm, fact_content


REPAIR = runpy.run_path(str(Path(__file__).resolve().parents[1] / "scripts/repair-saved-evidence.py"))["repair"]
TEXT = "Put the judge in jail take her to the gallows let’s watch"
STRAIGHT_TEXT = TEXT.replace("’", "'")


def incident(excerpt=STRAIGHT_TEXT):
    harm = detailed_harm(excerpt, score=70, level="critical", categories=["incitement"])
    harm["findings"][0].update(category="incitement", target="the judge",
                               explanation="The command calls for the execution of a judge.")
    return FactReview(**fact_content(verdict="opinion", claims=[], sources=[], content_harm=harm),
                      model="fixture", checked_at="2026-11-28T14:32:01Z",
                      verification_method="no_external_evidence", sources_checked=False,
                      images_included=0, latency_ms=1)


def test_cleanup_removes_placeholders_without_changing_paragraphs_or_emoji():
    assert clean_text("A\ufffcB\ufeff\x00\n 👩‍⚖️\ufffd") == "A B\n 👩‍⚖️"
    assert html_to_text("<p>A&#xfffc;B&shy;</p>") == "A B"
    assert clean_text(clean_text(TEXT + "\ufffc")) == TEXT


def test_matching_preserves_exact_wording_and_rejects_ambiguous_or_changed_evidence():
    raw = TEXT + "\ufffc"
    normalized = "PUT the judge in jail take her to the gallows\nlet's watch"
    text = clean_text(raw)
    assert unique_evidence_range(text, normalized) == (0, len(TEXT))
    assert unique_evidence_range("TWO Two", "Two") == (4, 7)
    assert unique_evidence_range("Two two", "TWO") is None
    assert unique_evidence_range("You owe 12 dollars.", "You owe 13 dollars.") is None
    repeated = "Example sentence. "
    assert anchored_evidence_ranges(repeated * 2, "Example sentence.") == [(0, 17), (18, 35)]
    with pytest.raises(ServiceError, match="invalid result"):
        anchor_findings(ReviewRequest(text="Unrelated wording.", item_type="comment"), incident(), strict=True)


def test_real_case_shape_is_repaired_without_overwriting_saved_evidence():
    store = ReviewRegistry()
    raw = ReviewRequest(item_id="123", item_type="comment", text=TEXT + "\ufffc",
                        context="Author: @fixture. Parent post: Example\u200b.")
    fact = incident()
    key = input_key(raw)
    assert seed_historical_result(store, store.claim_many([key])[key], fact, "sourced-review")
    store.remember(raw, key)
    # Recreate existing persisted input from before the ingestion fix.
    with store._connection(write=True) as db:
        db.execute("INSERT INTO observed_items VALUES(?,?,?)", ("123", raw.model_dump_json(), 1))
        db.execute("INSERT INTO item_display VALUES(?,?,?)", ("123", key, json.dumps({"content_text": raw.text})))
    dry = REPAIR(store)
    assert dry["reanchored_reviews"] == dry["cleaned_display_rows"] == 1
    assert store.observed("123") == raw

    run = REPAIR(store, apply=True)
    assert run["reanchored_reviews"] == run["grounded_violence_comparisons"] == 1
    assert not run["needs_recheck"]
    assert store.observed("123") == clean_review_input(raw)
    reviewed = saved_review("123", store=store)
    assert 80 <= reviewed.harm.score < 100 and reviewed.fact_check.checked_at == fact.checked_at
    assert reviewed.fact_check.content_harm.findings[0].excerpt == TEXT
    assert reviewed.christlike.verdict == "in_tension"
    assert reviewed.christlike.signals[0].scripture.reference.startswith("Luke 6:")
    assert not reviewed.highlight_recheck_required
    assert store.read_many([key], FactReview, "sourced-review")[key].value == fact
    again = REPAIR(store, apply=True)
    assert not again.get("reanchored_reviews") and not again.get("cleaned_observed_inputs")


@pytest.mark.parametrize("text,excerpt", [
    (f'The speaker wrote “{TEXT}”. I condemn that.', TEXT),
    (f"I condemn the words ‘{TEXT}’.", TEXT),
    (f'The speaker wrote “{TEXT}”. I condemn that.', f'The speaker wrote “{TEXT}”. I condemn that.'),
    (f"He wrote '{STRAIGHT_TEXT}'.", TEXT),
])
def test_quoted_condemnation_does_not_inherit_violent_teaching(text, excerpt):
    from app.christlike import christian_alignment

    body = ReviewRequest(text=text, item_type="comment")
    result = christian_alignment(body, incident(excerpt))
    assert result.verdict == "unclear" and not result.signals and result.evidence_note


def test_comparison_keeps_explicit_endorsement_of_quoted_harm():
    from app.christlike import christian_alignment

    text = f'Someone wrote “{TEXT}”. I agree with that call.'
    result = christian_alignment(ReviewRequest(text=text, item_type="comment"), incident(text))
    assert result.verdict == "in_tension" and result.signals[0].excerpt == text
