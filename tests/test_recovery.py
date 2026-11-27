import json
import os
import sqlite3
import subprocess
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor

import httpx
import pytest

from app import agent, budget, http_transport, session, truth_client
from app.cache import ResultCache
from app.errors import ServiceError
from app.harm import score_texts
from app.models import HarmScore
from app.settings import get_settings
from app.truth_client import TruthClient, TruthClientError, _next_max_id_from_link
from test_agent import brief_data, item, provider


def link(cursor):
    return {"link": f'<https://example.com/page?max_id={cursor}>; rel="next"'}


def test_later_page_failure_preserves_earlier_rows(monkeypatch):
    calls = []
    def get(*args, **kwargs):
        calls.append(kwargs)
        if len(calls) == 1:
            return [{"id": "1", "content": "first"}], link("2")
        raise TruthClientError()
    monkeypatch.setattr(TruthClient, "_get", get)
    result = TruthClient().descendants("1")
    assert len(result.rows) == 1 and result.coverage.pages_fetched == 1
    assert not result.coverage.complete and result.coverage.stop_reason == "upstream_error"
    assert result.error == "truth_failed"


def test_repeated_cursor_and_duplicate_rows_stop(monkeypatch):
    calls = []
    def get(*args, **kwargs):
        calls.append(kwargs)
        return [{"id": "1", "content": "first"}], link("2")
    monkeypatch.setattr(TruthClient, "_get", get)
    result = TruthClient().descendants("1", max_pages=5)
    assert len(calls) == 2 and len(result.rows) == 1
    assert result.coverage.stop_reason == "repeated_cursor"


def test_page_limit_and_invalid_rows_are_partial(monkeypatch):
    monkeypatch.setattr(TruthClient, "_get", lambda *a, **kw: ([{"id": "1", "content": "one"}], link("2")))
    result = TruthClient().descendants("1", max_pages=1)
    assert result.coverage.stop_reason == "max_pages"
    monkeypatch.setattr(TruthClient, "_get", lambda *a, **kw: ([{"id": "1", "content": "one"}, {"id": "bad", "content": "bad"}], {}))
    result = TruthClient().descendants("1")
    assert len(result.rows) == 1 and result.coverage.stop_reason == "invalid_rows"
    assert result.error == "truth_invalid_response"


@pytest.mark.parametrize("raw", ['<https://host/page?max_id=../x>; rel="next"', '<https://host/page>; rel="next"', 'invalid; rel="next"'])
def test_malformed_next_link_rejected(raw):
    with pytest.raises(ValueError):
        _next_max_id_from_link(raw)


def test_oldest_comments_follow_offsets_until_first_100(monkeypatch):
    calls = []

    def get(self, path, **kwargs):
        params = kwargs["params"]
        calls.append(params)
        offset = int(params.get("offset", 0))
        rows = [{"id": str(i + 1), "content": f"comment {i}"} for i in range(offset, offset + 20)]
        # Never follow this URL or adopt its sort; only the validated offset.
        return rows, {"link": f'<https://elsewhere.test/?offset={offset + 20}&sort=trending>; rel="next"'}

    monkeypatch.setattr(TruthClient, "_get", get)
    result = TruthClient().descendants("1", sort="oldest", max_pages=20, limit_total=100)
    assert len(result.rows) == 100
    assert [row["id"] for row in result.rows] == [str(i) for i in range(1, 101)]
    assert [int(p.get("offset", 0)) for p in calls] == [0, 20, 40, 60, 80]
    assert all(p["sort"] == "oldest" for p in calls)
    assert result.coverage.stop_reason == "comment_limit"


@pytest.mark.parametrize("query", ["offset=-1", "offset=1.5", "offset=9999999999", "offset=20&max_id=1", "offset=20&offset=40"])
def test_bad_offset_cursors_preserve_partial_rows(monkeypatch, query):
    monkeypatch.setattr(TruthClient, "_get", lambda *a, **kw: ([{"id": "1", "content": "first"}],
        {"link": f'<https://example.test/?{query}>; rel="next"'}))
    result = TruthClient().descendants("1", sort="oldest")
    assert len(result.rows) == 1
    assert result.coverage.stop_reason == "upstream_error"


def test_nonadvancing_offset_stops(monkeypatch):
    monkeypatch.setattr(TruthClient, "_get", lambda *a, **kw: ([{"id": "1", "content": "first"}],
        {"link": '<https://example.test/?offset=0>; rel="next"'}))
    result = TruthClient().descendants("1", sort="oldest")
    assert len(result.rows) == 1
    assert result.coverage.stop_reason == "repeated_cursor"


def test_pagination_budget_prevents_next_request(monkeypatch):
    calls = []
    def get(*a, **kw):
        calls.append(1)
        budget._current.set(budget.Deadline(0))
        return [{"id": "1", "content": "first"}], link("2")
    monkeypatch.setattr(TruthClient, "_get", get)
    with budget.work_budget():
        result = TruthClient().descendants("1")
    assert len(calls) == 1 and len(result.rows) == 1
    assert result.coverage.stop_reason == "budget_exhausted"


def test_transport_budget_prevents_fallback(monkeypatch):
    def exhausted(*a, **kw):
        assert 0 < kw["timeout"] <= 12
        budget._current.set(budget.Deadline(0))
        return 403, {}, b"Just a moment"
    monkeypatch.setattr(http_transport, "_via_httpx", exhausted)
    monkeypatch.setattr(http_transport, "_via_curl_cffi", lambda *a, **kw: pytest.fail("Fallback after deadline"))
    with budget.work_budget():
        with pytest.raises(ServiceError) as exc:
            http_transport.request("GET", "https://example.com")
    assert exc.value.code == "deadline_exceeded"


def test_transport_default_is_http1(monkeypatch):
    calls = []
    def factory(**kwargs):
        assert kwargs["http2"] is False and kwargs["follow_redirects"] is False
        calls.append(kwargs)
        return original(transport=httpx.MockTransport(lambda r: httpx.Response(200, json=[])), **kwargs)
    original = httpx.Client
    monkeypatch.setattr(http_transport.httpx, "Client", factory)
    assert http_transport.request("GET", "https://example.com")[0] == 200
    assert len(calls) == 1


def test_budget_stops_provider_chunks_and_retains_scores(monkeypatch):
    monkeypatch.setenv("AGENT_HARM_BATCH", "1")
    calls = []
    def handler(request):
        calls.append(request)
        budget._current.set(budget.Deadline(0))
        return httpx.Response(200, json={"choices": [{"finish_reason": "stop", "message": {"content": json.dumps({"items": [item()]})}}]})
    monkeypatch.setattr(agent, "_http_client", lambda **kw: httpx.Client(transport=httpx.MockTransport(handler), **kw))
    with budget.work_budget():
        scores = score_texts(["first", "second", "third"])
    assert len(calls) == 1
    assert [s.engine for s in scores] == ["agent", "heuristic", "heuristic"]
    assert [s.fallback_reason for s in scores[1:]] == ["deadline_exceeded"] * 2
    assert score_texts(["first"])[0].cached and len(calls) == 1


def test_brief_deadline_cannot_store_success(monkeypatch):
    def respond(**kw):
        budget._current.set(budget.Deadline(0))
        return brief_data(), "gpt-6.1-terra", 1
    monkeypatch.setattr(agent, "_llm_json", respond)
    with budget.work_budget():
        with pytest.raises(ServiceError) as exc:
            agent.analyze_thread(post_text="test")
    assert exc.value.status == 504
    with sqlite3.connect(get_settings().cache_path) as db:
        assert db.execute("SELECT COUNT(*) FROM results").fetchone()[0] == 0


def set_credentials(monkeypatch):
    monkeypatch.setenv("TRUTH_USERNAME", "dummy-user")
    monkeypatch.setenv("TRUTH_PASSWORD", "dummy-password")
    monkeypatch.setenv("TRUTH_OAUTH_CLIENT_ID", "dummy-client")
    monkeypatch.setenv("TRUTH_OAUTH_CLIENT_SECRET", "dummy-client-secret")


def test_concurrent_401s_share_replacement_signin(monkeypatch):
    set_credentials(monkeypatch)
    monkeypatch.setattr(session, "_access_token", "old-token")
    barrier = threading.Barrier(2)
    signins, requests = [], []
    def signin(method, url, **kwargs):
        signins.append(1)
        assert kwargs["data"]["client_secret"] == "dummy-client-secret"
        return 200, {}, b'{"access_token":"new-token"}'
    def upstream(method, url, **kwargs):
        token = kwargs["headers"]["Authorization"]
        requests.append(token)
        if token == "Bearer old-token":
            barrier.wait(timeout=3)
            return 401, {}, b'"private body"'
        return 200, {}, b'[]'
    monkeypatch.setattr(session, "http_request", signin)
    monkeypatch.setattr(truth_client, "http_request", upstream)
    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(lambda _: TruthClient().descendants("1"), range(2)))
    assert all(result.coverage.complete for result in results)
    assert len(signins) == 1
    assert requests.count("Bearer old-token") == requests.count("Bearer new-token") == 2


def test_request_retries_401_only_once(monkeypatch):
    set_credentials(monkeypatch)
    monkeypatch.setattr(session, "_access_token", "old-token")
    calls = []
    monkeypatch.setattr(session, "http_request", lambda *a, **kw: (200, {}, b'{"access_token":"new-token"}'))
    def upstream(*a, **kw):
        calls.append(1)
        return 401, {}, b'"private body"'
    monkeypatch.setattr(truth_client, "http_request", upstream)
    result = TruthClient().descendants("1")
    assert len(calls) == 2 and result.coverage.stop_reason == "auth_required"
    assert result.error == "session_unauthorized"


@pytest.mark.parametrize("status,body", [(401, b'"dummy-password"'), (200, b'<p>dummy-password</p>'), (200, b'{"access_token":null}')])
def test_signin_errors_are_safe_and_backed_off(monkeypatch, status, body):
    set_credentials(monkeypatch)
    calls = []
    def signin(*a, **kw):
        calls.append(1)
        return status, {}, body
    monkeypatch.setattr(session, "http_request", signin)
    for _ in range(2):
        with pytest.raises(session.SessionError) as exc:
            session.get_access_token()
        assert "dummy-password" not in str(exc.value)
    assert len(calls) == 1
    assert session.session_status()["last_error"] == "session_unavailable"


def test_committed_score_and_brief_reused_by_fresh_process(provider):
    score_texts(["restart"])
    agent.analyze_thread(post_text="restart")
    script = '''
import socket
socket.socket.connect = lambda *a, **kw: (_ for _ in ()).throw(AssertionError("Network"))
from app import agent
from app.harm import score_texts
agent._llm_json = lambda **kw: (_ for _ in ()).throw(AssertionError("Provider called"))
assert score_texts(["restart"])[0].cached
assert agent.analyze_thread(post_text="restart").cached
print("fresh-process-cache-hit")
'''
    environment = {**os.environ, "PYTHON_DOTENV_DISABLED": "1", "AGENT_CACHE_PATH": str(get_settings().cache_path)}
    environment.pop("OPENAI_API_KEY", None)
    process = subprocess.run([sys.executable, "-c", script], capture_output=True, text=True, env=environment, timeout=10)
    assert process.returncode == 0, process.stderr
    assert process.stdout.strip() == "fresh-process-cache-hit"
    assert len(provider) == 2


def test_concurrent_same_score_and_forced_brief_share_work(monkeypatch):
    calls = []
    lock = threading.Lock()
    def respond(**kwargs):
        with lock:
            calls.append(kwargs["schema"].__name__)
        time.sleep(0.08)
        data = {"items": [item()]} if kwargs["schema"].__name__ == "AgentHarmBatch" else brief_data()
        return data, "gpt-6.1-terra", 1
    monkeypatch.setattr(agent, "_llm_json", respond)
    with ThreadPoolExecutor(max_workers=4) as pool:
        scores = list(pool.map(lambda _: score_texts(["same"])[0], range(4)))
    assert len(calls) == 1 and sum(score.cached for score in scores) == 3
    agent.analyze_thread(post_text="same")
    with ThreadPoolExecutor(max_workers=4) as pool:
        briefs = list(pool.map(lambda _: agent.analyze_thread(post_text="same", use_cache=False), range(4)))
    assert calls == ["AgentHarmBatch", "BriefContent", "BriefContent"]
    assert sum(brief.cached for brief in briefs) == 3


def test_cache_wait_obeys_work_budget():
    store = ResultCache(get_settings().cache_path)
    key = agent.harm_key("waiting")
    store.claim_many([key])
    with budget.work_budget(0.02):
        with pytest.raises(ServiceError) as exc:
            score_texts(["waiting"])
    assert exc.value.code == "deadline_exceeded"
    assert store.read_many([key], HarmScore, "harm") == {}
