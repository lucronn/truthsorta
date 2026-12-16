import json
import sqlite3

import httpx
import pytest

from app import agent
from app.errors import CacheError, ServiceError
from app.harm import score_texts
from app.models import AgentHarmBatch, BriefContent
from app.settings import get_settings


def brief_data():
    return {"summary": "A fixture post and its context.", "key_points": ["A point"],
            "overall_factuality": "unverifiable", "claims": [{"claim": "A claim", "verdict": "unverifiable", "confidence": 0.0, "rationale": "No external evidence"}],
            "comment_themes": []}


def item(i=0, **overrides):
    return {"i": i, "level": "low", "score": 12, "categories": [], "rationale": "Fixture rationale", **overrides}


@pytest.fixture
def provider(monkeypatch):
    calls = []

    def respond(**kwargs):
        calls.append(kwargs)
        if kwargs["schema"] is BriefContent:
            return brief_data(), get_settings().model, 1
        rows = json.loads(kwargs["user"])["items"]
        return {"items": [item(row["i"]) for row in rows]}, get_settings().model, 1

    monkeypatch.setattr(agent, "_llm_json", respond)
    return calls


def test_text_only_model_maxima_are_calibrated_on_fresh_and_cached_reads(monkeypatch):
    calls = []

    def respond(**kwargs):
        calls.append(1)
        return {"items": [item(level="critical", score=100, categories=["incitement", "hate_slur"])]}, "fixture", 1

    monkeypatch.setattr(agent, "_llm_json", respond)
    fresh = score_texts(["A"])[0]
    cached = score_texts(["A"])[0]
    assert len(calls) == 1 and cached.cached
    assert 80 <= fresh.score == cached.score < 100
    assert fresh.level == cached.level == "critical"


def test_deduplicate_and_reuse_across_batches(provider):
    first = score_texts(["A", "B", "A"])
    assert len(first) == 3
    assert len(json.loads(provider[0]["user"])["items"]) == 2
    second = score_texts(["B", "C"])
    assert len(provider) == 2
    assert json.loads(provider[1]["user"])["items"] == [{"i": 0, "text": "C"}]
    assert second[0].cached and not second[1].cached
    assert first[0] is not first[2]


def test_cached_scores_work_without_key(provider, monkeypatch):
    score_texts(["retained"])
    monkeypatch.delenv("OPENAI_API_KEY")
    get_settings.cache_clear()
    assert score_texts(["retained"])[0].engine == "agent"
    assert len(provider) == 1


def test_keys_include_model_rubric_and_context_but_not_credentials(monkeypatch):
    original = agent.harm_key("A")
    monkeypatch.setenv("OPENAI_API_KEY", "changed-test-key")
    monkeypatch.setenv("AGENT_HARM_BATCH", "1")
    get_settings.cache_clear()
    assert agent.harm_key("A") == original
    monkeypatch.setenv("AGENT_MODEL", "different-model")
    get_settings.cache_clear()
    assert agent.harm_key("A") != original
    previous = agent.harm_key("A")
    monkeypatch.setattr(agent, "_HARM_SYSTEM", agent._HARM_SYSTEM + " revision")
    assert agent.harm_key("A") != previous
    key = agent.brief_key("post", ["comment"], "meta", ["https://example.com/a.png"])
    assert key != agent.brief_key("post", ["comment"], "other", ["https://example.com/a.png"])
    assert key != agent.brief_key("post", ["comment"], "meta", ["https://example.com/b.png"])


def test_partial_failure_retains_valid_chunks(monkeypatch):
    monkeypatch.setenv("AGENT_HARM_BATCH", "1")
    calls = []

    def respond(**kwargs):
        text = json.loads(kwargs["user"])["items"][0]["text"]
        calls.append(text)
        if text == "B":
            raise ServiceError("agent_failed")
        return {"items": [item()]}, "gpt-6.1-terra", 1

    monkeypatch.setattr(agent, "_llm_json", respond)
    scores = score_texts(["A", "B"])
    assert [s.engine for s in scores] == ["agent", "heuristic"]
    assert scores[1].fallback_reason == "agent_failed"
    again = score_texts(["B", "A"])
    assert [s.engine for s in again] == ["heuristic", "agent"]
    assert len(calls) == 2
    with sqlite3.connect(get_settings().cache_path) as connection:
        connection.execute("UPDATE jobs SET retry_at=0")
    score_texts(["B", "A"])
    assert calls == ["A", "B", "B"]


def test_missing_duplicate_and_invalid_items_fall_back(monkeypatch):
    def respond(**kwargs):
        rows = json.loads(kwargs["user"])["items"]
        # Claim ordering is independent of input ordering; assess indices directly.
        return {"items": [item(0), item(1), item(1), item(2, score=101)]}, "gpt-6.1-terra", 1
    monkeypatch.setattr(agent, "_llm_json", respond)
    scores = score_texts(["a", "b", "c", "d"])
    assert len(scores) == 4
    assert sum(s.engine == "agent" for s in scores) == 1
    assert sum(s.fallback_reason == "agent_invalid_response" for s in scores) == 3


@pytest.mark.parametrize("overrides", [
    {"score": float("nan")}, {"score": float("inf")}, {"score": -1},
    {"score": "12"}, {"level": "unknown"}, {"categories": ["unknown"]},
    {"rationale": []}, {"rationale": " "}, {"i": True},
])
def test_invalid_item_does_not_damage_other_items(overrides):
    result = agent._valid_harm_items({"items": [{**item(0), **overrides}, item(1)]}, 2, "fixture-model")
    assert 0 not in result and 1 in result


def test_empty_and_intentional_heuristic_results_are_cached(monkeypatch):
    monkeypatch.setenv("AGENT_SCORING", "0")
    monkeypatch.setattr(agent, "_llm_json", lambda **kw: pytest.fail("Provider must not be called"))
    first = score_texts(["", "I will kill you"])
    second = score_texts(["", "I will kill you"])
    assert all(score.engine == "heuristic" for score in first)
    assert all(score.cached for score in second)
    assert second[1].score > 0


def test_brief_cache_context_and_zero_confidence(provider):
    first = agent.analyze_thread(post_text="p", post_meta="one")
    second = agent.analyze_thread(post_text="p", post_meta="one")
    third = agent.analyze_thread(post_text="p", post_meta="two")
    assert not first.cached and second.cached and not third.cached
    assert first.claims[0].confidence == 0.0
    assert len(provider) == 2
    assert not second.externally_verified


def test_failed_refresh_preserves_completed_brief(provider, monkeypatch):
    old = agent.analyze_thread(post_text="p")
    monkeypatch.setattr(agent, "_llm_json", lambda **kw: ({"summary": []}, "gpt-6.1-terra", 1))
    with pytest.raises(ServiceError, match="invalid result"):
        agent.analyze_thread(post_text="p", use_cache=False)
    again = agent.analyze_thread(post_text="p")
    assert again.cached and again.summary == old.summary


def test_unavailable_cache_never_calls_provider(provider, monkeypatch, tmp_path):
    file = tmp_path / "file"
    file.write_text("fixture")
    monkeypatch.setenv("AGENT_CACHE_PATH", str(file / "invalid.db"))
    with pytest.raises(CacheError):
        score_texts(["never sent"])
    assert provider == []


def test_model_request_is_compatible_and_images_are_parts(monkeypatch):
    requests = []

    def transport(request):
        requests.append(request)
        return httpx.Response(200, json={"choices": [{"finish_reason": "stop", "message": {"content": json.dumps(brief_data())}}]})

    def factory(**kwargs):
        assert kwargs["http2"] is False and kwargs["follow_redirects"] is False
        assert 0 < kwargs["timeout"] <= 12
        return httpx.Client(transport=httpx.MockTransport(transport), **kwargs)

    monkeypatch.setattr(agent, "_http_client", factory)
    result = agent.analyze_thread(post_text="photo", image_urls=["https://example.com/photo.png"])
    body = json.loads(requests[0].content)
    assert body["model"] == "gpt-6.1-terra"
    assert body["reasoning_effort"] == "none"
    assert body["max_completion_tokens"] == 1200 and "max_tokens" not in body
    assert body["response_format"]["type"] == "json_schema"
    assert body["store"] is False
    parts = body["messages"][1]["content"]
    assert parts[1] == {"type": "image_url", "image_url": {"url": "https://example.com/photo.png", "detail": "auto"}}
    assert result.input_coverage.images_included == 1
    assert requests[0].headers["authorization"] == "Bearer offline-test-key"


@pytest.mark.parametrize("status", [400, 401, 429, 503])
def test_provider_error_never_retries_format_or_echoes_body(monkeypatch, status):
    calls = []
    def handler(request):
        calls.append(request)
        return httpx.Response(status, text="synthetic-sensitive-upstream-body")
    monkeypatch.setattr(agent, "_http_client", lambda **kw: httpx.Client(transport=httpx.MockTransport(handler), **kw))
    with pytest.raises(ServiceError) as exc:
        agent.analyze_thread(post_text="test")
    assert len(calls) == 1
    assert "synthetic" not in str(exc.value)


@pytest.mark.parametrize("message,finish", [({"content": "{}"}, "length"), ({"content": "{}", "refusal": "No"}, "stop"), ({"content": "not json"}, "stop")])
def test_incomplete_or_refused_provider_output_is_not_success(monkeypatch, message, finish):
    handler = lambda request: httpx.Response(200, json={"choices": [{"finish_reason": finish, "message": message}]})
    monkeypatch.setattr(agent, "_http_client", lambda **kw: httpx.Client(transport=httpx.MockTransport(handler), **kw))
    with pytest.raises(ServiceError):
        agent.analyze_thread(post_text="test")
    with sqlite3.connect(get_settings().cache_path) as connection:
        assert connection.execute("SELECT COUNT(*) FROM results").fetchone()[0] == 0
