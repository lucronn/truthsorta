import json

import httpx
import pytest

from app import review
from app.comment_selection import RelatedComment
from app.review_models import ReviewRequest
from test_reader import SOURCE, detailed_harm, fact_content, response_body, source_provider
from test_agent import provider


def coded_content(category="dog_whistle"):
    harm = detailed_harm("They control every bank", score=30, level="medium", categories=[category])
    harm["findings"][0].update(category=category, source_urls=[SOURCE],
                               explanation="A documented trope, with targeting in the surrounding text.")
    return fact_content(content_harm=harm)


def install(monkeypatch, data):
    calls = []
    def handler(request):
        calls.append(json.loads(request.content))
        return httpx.Response(200, json=response_body(data))
    monkeypatch.setattr(review, "_http_client", lambda **kw: httpx.Client(transport=httpx.MockTransport(handler), **kw))
    return calls


@pytest.mark.parametrize("text", ["thank you sir", "MAGA!", "#MAGA 🇺🇸", "Thanks 🙏", ""])
def test_skipped_comments_have_no_model_score_or_fact_check(text, provider, source_provider):
    result = review.review_item(ReviewRequest(text=text, item_type="comment"))
    assert result.disposition == "skipped"
    assert result.harm is result.fact_check is result.harm_composition is None
    assert not provider and not source_provider


def test_post_and_image_acknowledgments_are_still_reviewed(provider, source_provider):
    post = review.review_item(ReviewRequest(text="MAGA"))
    assert post.fact_check.fact_check_status == "no_verifiable_claim"
    assert post.fact_check.provider == "local"
    result = review.review_item(ReviewRequest(text="MAGA", item_type="comment", image_urls=["https://example.org/p.png"]))
    assert result.fact_check.images_included == 1
    assert len(source_provider) == 1 and not provider


def test_full_text_parent_and_observed_examples_reach_single_request(monkeypatch, provider):
    text = "ordinary opening " * 200 + "They control every bank"
    calls = install(monkeypatch, coded_content())
    body = ReviewRequest(text=text, context="Parent context", item_type="comment",
                         related_comments=[RelatedComment(id="12", author="other", text=text[-200:])])
    result = review.review_item(body)
    assert result.disposition == "show" and result.harm.score == 30
    sent = json.loads(calls[0]["input"][0]["content"][0]["text"])
    assert sent["text"] == text and sent["context"] == body.context
    assert sent["related_comments"][0]["id"] == "12"
    assert calls[0]["max_tool_calls"] == 6 and calls[0]["max_output_tokens"] == 6000
    assert not provider
    assert review.review_item(body).fact_check.cached and len(calls) == 1


@pytest.mark.parametrize("case", ["uncited_code", "invented_quote", "parent_quote", "unknown_claim", "intent_missing", "intent_unsourced", "coordination_unsourced", "repetition_missing", "possible_only_score", "made_up_image"])
def test_unfounded_findings_fail_closed(monkeypatch, case):
    data = coded_content()
    finding = data["content_harm"]["findings"][0]
    if case == "uncited_code": finding["source_urls"] = []
    elif case in {"invented_quote", "parent_quote"}: finding["excerpt"] = "Not in this item"
    elif case == "unknown_claim": finding["claim_indices"] = [7]
    elif case.startswith("intent"):
        finding.update(category="disinformation", claim_indices=[0], intent_evidence="Documented deception" if case.endswith("unsourced") else None)
        data['claims'][0]['verdict'] = 'disputed'
        data["content_harm"].update(score=0, level="none", categories=["disinformation"])
        if case.endswith("unsourced"): finding["source_urls"] = []
    elif case == "coordination_unsourced":
        finding.update(category="harassment_campaign", campaign_scope="documented_campaign", source_urls=[])
        data["content_harm"]["categories"] = ["harassment_campaign"]
    elif case == "repetition_missing":
        finding.update(category="harassment_campaign", campaign_scope="observed_repetition")
        data["content_harm"]["categories"] = ["harassment_campaign"]
    elif case == "possible_only_score": finding["status"] = "possible"
    elif case == "made_up_image": finding["evidence_from"] = "image"
    install(monkeypatch, data)
    result = review.review_item(ReviewRequest(text="They control every bank", context="Not in this item", item_type="comment"))
    assert result.error_code == "agent_invalid_response" and result.disposition == "unavailable"
    assert result.fact_check is None


def test_ambiguous_only_and_benign_reviews_are_hidden(monkeypatch):
    data = coded_content()
    data['content_harm'].update(score=0, level='none', categories=[])
    data['content_harm']['findings'][0].update(status='possible', source_urls=[], confidence='low')
    install(monkeypatch, data)
    result = review.review_item(ReviewRequest(text='They control every bank', item_type='comment'))
    assert result.disposition == 'hide' and result.harm.score == 0
    assert result.fact_check.content_harm.findings[0].status == 'possible'


def test_misinformation_counts_once_and_does_not_assert_intent(monkeypatch):
    data = coded_content('misinformation')
    data.update(verdict='disputed')
    data['claims'][0].update(verdict='disputed')
    data['content_harm'].update(score=0, level='none')
    data['content_harm']['findings'][0].update(claim_indices=[0], intent_evidence=None)
    install(monkeypatch, data)
    result = review.review_item(ReviewRequest(text='They control every bank', item_type='comment'))
    assert result.content_harm.score == 0 and result.harm.score == 23
    assert result.disposition == 'show'
    assert 'disinformation' not in result.harm.categories


def test_rubric_and_peer_context_change_cache_identity(monkeypatch):
    body = ReviewRequest(text='Substantive comment')
    before = review.review_key(body)
    monkeypatch.setattr(review, 'RUBRIC_VERSION', 'test-new-rubric')
    assert review.review_key(body) != before
    assert review.review_key(body) != review.review_key(body.model_copy(update={'related_comments':[RelatedComment(id='1', author='a', text='Substantive comment')]}))
