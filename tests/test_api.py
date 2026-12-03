import json
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

from app import agent, main
from app.errors import ServiceError
from app.models import CommentCoverage
from app.settings import get_settings
from app.truth_client import Descendants, TruthClientError
from test_agent import brief_data, item, provider


def test_direct_reader_serves_only_the_built_frontend_and_keeps_api_routes(tmp_path, monkeypatch):
    reader = tmp_path / "reader"
    (reader / "assets").mkdir(parents=True)
    (reader / "brand").mkdir()
    (reader / "index.html").write_text("<title>TruthSorta</title>")
    (reader / "assets" / "index-build.js").write_text("window.readerReady = true;")
    (reader / "unpublished.txt").write_text("outside the asset mounts")
    monkeypatch.setenv("TRUTH_READER_DIR", str(reader))
    client = TestClient(main.create_app())
    root = client.get("/")
    assert root.headers["content-type"].startswith("text/html")
    assert root.text == "<title>TruthSorta</title>"
    assert client.get("/assets/index-build.js").text == "window.readerReady = true;"
    assert client.get("/unpublished.txt").status_code == 404
    assert client.get("/health").json()["ok"]


class FakeTruth:
    def __init__(self):
        self.post = {"id": "1", "content": "<p>Post</p>", "replies_count": 0, "account": {"acct": "fixture"}}
        self.rows = [{"id": "2", "content": "<p>A</p>"}, {"id": "3", "content": "<p>B</p>"}]
        self.coverage = CommentCoverage()
        self.descendant_calls = 0

    def status(self, status_id):
        return self.post

    def descendants(self, *args, **kwargs):
        self.descendant_calls += 1
        return Descendants(rows=self.rows, coverage=self.coverage)

    def lookup_account(self, acct):
        return {"id": "1"}

    def account_statuses(self, *args, **kwargs):
        return [self.post]

    def close(self):
        pass


@pytest.fixture
def truth(monkeypatch):
    upstream = FakeTruth()
    monkeypatch.setattr(main, "_client", lambda: upstream)
    main._account_id.cache_clear()
    return upstream


def client():
    return TestClient(main.create_app())


def test_scores_reused_across_all_endpoints(provider, truth):
    api = client()
    assert not api.post("/score", json={"text": "A"}).json()["cached"]
    batch = api.post("/score/batch", json={"texts": ["B", "A", "A"]}).json()
    assert batch["engine"] == "agent"
    assert [row["input_index"] for row in batch["items"]] == [0, 1, 2]
    assert [row["harm"]["cached"] for row in batch["items"]] == [False, True, True]
    for path in ["/posts/1", "/posts/1/comments"]:
        response = api.get(path)
        assert response.status_code == 200, response.text
        data = response.json()
        assert data["comments_total"] == 0
        assert data["comments_fetched"] == data["comments_returned"] == 2
        assert all(row["harm"]["cached"] for row in data["comments"])
    assert len(provider) == 2
    filtered = api.get("/posts/1?min_harm=high").json()
    assert filtered["comments_fetched"] == 2 and filtered["comments_returned"] == 0


def test_mixed_batch_ranks_and_preserves_indices(monkeypatch):
    monkeypatch.setattr(agent, "_llm_json", lambda **kw: ({"items": [item(0, level="critical", score=99)]}, "fixture", 1))
    data = client().post("/score/batch", json={"texts": ["A", "B", "A"]}).json()
    assert data["engine"] == "mixed"
    assert [row["input_index"] for row in data["items"]] == [0, 2, 1]
    assert [row["harm"]["engine"] for row in data["items"]] == ["agent", "agent", "heuristic"]


def test_heuristic_and_empty_batches(monkeypatch):
    monkeypatch.setenv("AGENT_SCORING", "0")
    api = client()
    for _ in range(2):
        data = api.post("/score/batch", json={"texts": ["", "benign"]}).json()
        assert data["engine"] == "heuristic"
    assert all(row["harm"]["cached"] for row in data["items"])
    assert api.post("/score/batch", json={"texts": []}).json() == {"count": 0, "engine": "heuristic", "items": []}


def test_image_only_brief_and_comment_skip(provider, truth):
    truth.post.update(content="", media_attachments=[
        {"type": "image", "url": "https://example.com/a.png"},
        {"type": "image", "url": "https://example.com/a.png"},
        {"type": "image", "url": "https://127.0.0.1/private.png"},
        {"type": "video", "url": "https://example.com/movie.mp4"},
        {"type": "image", "preview_url": "https://example.com/b.png"},
    ])
    api = client()
    response = api.get("/posts/1/brief?max_comments=0")
    assert response.status_code == 200, response.text
    coverage = response.json()["input_coverage"]
    assert truth.descendant_calls == 0
    assert provider[0]["images"] == ["https://example.com/a.png", "https://example.com/b.png"]
    assert coverage["images_available"] == 4 and coverage["images_included"] == 2
    assert coverage["images_omitted"] == 2 and coverage["attachments_omitted"] == 3
    assert coverage["comments_stop_reason"] == "not_requested"
    disabled = api.get("/posts/1/brief?max_comments=0&include_images=false").json()
    assert disabled["input_coverage"]["images_included"] == 0
    assert not disabled["input_coverage"]["images_enabled"]
    assert provider[1]["images"] == []


def test_brief_cache_uses_current_retrieval_coverage(provider, truth):
    api = client()
    assert api.get("/posts/1/brief").status_code == 200
    truth.coverage = CommentCoverage(complete=False, pages_fetched=1, stop_reason="upstream_error", error_code="truth_failed")
    response = api.get("/posts/1/brief").json()
    assert response["cached"] and len(provider) == 1
    assert not response["input_coverage"]["comments_complete"]
    assert response["input_coverage"]["comments_error_code"] == "truth_failed"
    assert response["claims"][0]["confidence"] == 0
    assert response["verification_method"] == "model_only" and not response["externally_verified"]


def test_analyze_image_failure_is_explicit_and_not_cached(monkeypatch):
    monkeypatch.setattr(agent, "_llm_json", lambda **kw: (_ for _ in ()).throw(ServiceError("agent_failed")))
    response = client().post("/analyze", json={"post_text": "", "image_urls": ["https://example.com/a.png"]})
    assert response.status_code == 502
    assert response.json()["detail"]["code"] == "agent_failed"


@pytest.mark.parametrize("path", ["/posts/abc", "/posts/1%2F2", "/posts/" + "1" * 65, "/posts?max_id=1%2F2", "/posts/1/brief?max_comments=41"])
@pytest.mark.parametrize("relay", [False, True])
def test_invalid_identifiers_no_outbound(monkeypatch, path, relay):
    if relay:
        monkeypatch.setenv("TRUTH_RELAY_BASE", "https://relay.example")
    monkeypatch.setattr(main, "_client", lambda: pytest.fail("Truth call"))
    monkeypatch.setattr(main, "_relay_client", lambda **kw: pytest.fail("Relay call"))
    assert client().get(path).status_code == 422


@pytest.mark.parametrize("path,body", [
    ("/score", {"text": "x" * 20001}),
    ("/score/batch", {"texts": ["x" * 20001]}),
    ("/score/batch", {"texts": [""] * 501}),
    ("/analyze", {"post_text": "p", "comments": ["x" * 20001]}),
    ("/analyze", {"post_text": "p", "comments": [""] * 41}),
])
def test_request_limits_before_relay(monkeypatch, path, body):
    monkeypatch.setenv("TRUTH_RELAY_BASE", "https://relay.example")
    monkeypatch.setattr(main, "_relay_client", lambda **kw: pytest.fail("Relay call"))
    assert client().post(path, json=body).status_code == 422


def test_boundary_string_and_streamed_body_limit(monkeypatch, provider):
    api = client()
    assert api.post("/score", json={"text": "a" * 20000}).status_code == 200
    oversized = (b"x" * (1024 * 1024) for _ in range(5))
    response = api.post("/score", content=oversized, headers={"Content-Type": "application/json"})
    assert response.status_code == 413
    assert len(provider) == 1


def test_direct_redaction_and_errors(truth, monkeypatch):
    secret = "synthetic-known-password"
    monkeypatch.setenv("TRUTH_PASSWORD", secret)
    truth.post.update(nested={"password": "private", "safe": [{"access_token": "private", "apiKey": "private", "value": secret}]})
    api = client()
    raw = api.get("/posts?include_raw=true").json()[0]["raw"]
    assert raw["nested"] == {"safe": [{"value": "[redacted]"}]}
    assert secret not in api.get("/health").text
    monkeypatch.setattr(truth, "status", lambda *a: (_ for _ in ()).throw(TruthClientError("post_not_found")))
    assert api.get("/posts/1").status_code == 404
    monkeypatch.setattr(truth, "status", lambda *a: (_ for _ in ()).throw(RuntimeError(secret)))
    error = api.get("/posts/1")
    assert error.status_code == 500 and secret not in error.text


def install_relay(monkeypatch, handler):
    monkeypatch.setenv("TRUTH_RELAY_BASE", "https://relay.example")
    monkeypatch.setenv("CORS_ALLOW_ORIGINS", "https://allowed.example")
    def factory(**kw):
        assert kw["http2"] is False and kw["follow_redirects"] is False
        assert kw["timeout"] == 50
        return httpx.AsyncClient(transport=httpx.MockTransport(handler), **kw)
    monkeypatch.setattr(main, "_relay_client", factory)


def test_relay_redacts_and_allowlists_headers(monkeypatch):
    requests = []
    def handler(request):
        requests.append(request)
        return httpx.Response(200, json={"raw": {"password": "secret", "nested": [{"access_token": "secret", "ok": 1}]}}, headers={"set-cookie": "secret", "authorization": "secret", "x-secret": "secret", "access-control-allow-origin": "*", "retry-after": "60"})
    install_relay(monkeypatch, handler)
    response = client().get("/posts/1?include_raw=true", headers={"authorization": "Bearer user-value", "cookie": "private", "x-cron-secret": "private", "origin": "https://allowed.example"})
    assert response.status_code == 200
    assert response.json() == {"raw": {"nested": [{"ok": 1}]}}
    assert not ({"authorization", "cookie", "x-cron-secret", "origin"} & requests[0].headers.keys())
    assert not ({"authorization", "set-cookie", "x-secret"} & response.headers.keys())
    assert response.headers["access-control-allow-origin"] == "https://allowed.example"
    assert response.headers["retry-after"] == "60"


@pytest.mark.parametrize("case,expected", [("connect", 502), ("timeout", 504), ("html", 502), ("string", 502), ("error", 502), ("missing", 404)])
def test_relay_failure_and_cors(monkeypatch, case, expected):
    def handler(request):
        if case == "connect":
            raise httpx.ConnectError("secret")
        if case == "timeout":
            raise httpx.ReadTimeout("secret")
        if case == "html":
            return httpx.Response(502, text="<p>secret</p>")
        return httpx.Response(404 if case == "missing" else 401 if case == "error" else 200, json="secret")
    install_relay(monkeypatch, handler)
    api = client()
    for origin in ["https://allowed.example", "https://denied.example"]:
        headers = {"origin": origin}
        response = api.get("/posts/1", headers=headers)
        assert response.status_code == expected and "secret" not in response.text
        assert response.headers.get("access-control-allow-origin") == (origin if "allowed" in origin else None)
        preflight = api.options("/posts/1", headers={**headers, "access-control-request-method": "GET"})
        assert preflight.status_code == (200 if "allowed" in origin else 400)
        assert preflight.headers.get("access-control-allow-origin") == (origin if "allowed" in origin else None)


def test_direct_cors_success_error_and_preflight(monkeypatch):
    monkeypatch.setenv("CORS_ALLOW_ORIGINS", "https://allowed.example")
    api = client()
    for origin in ["https://allowed.example", "https://denied.example"]:
        for path in ["/health", "/posts/invalid"]:
            response = api.get(path, headers={"origin": origin})
            assert response.headers.get("access-control-allow-origin") == (origin if "allowed" in origin else None)
        response = api.options("/score", headers={"origin": origin, "access-control-request-method": "POST"})
        assert response.status_code == (200 if "allowed" in origin else 400)
    config = json.loads(Path("vercel.json").read_text())
    assert "headers" not in config


@pytest.mark.parametrize("method", ["GET", "POST"])
@pytest.mark.parametrize("relay", [False, True])
def test_cron_authentication_and_owner(monkeypatch, method, relay):
    calls = []
    secret = "synthetic-cron-secret"
    monkeypatch.setenv("CRON_SECRET", secret)
    if relay:
        def handler(request):
            calls.append(request)
            assert request.url.path == "/internal/resignin"
            assert request.method == method and request.headers["authorization"] == "Bearer " + secret
            assert "x-cron-secret" not in request.headers and not request.url.query
            return httpx.Response(200, json={"ok": True, "access_token": "private"})
        install_relay(monkeypatch, handler)
        monkeypatch.setattr(main, "get_access_token", lambda **kw: pytest.fail("Facade sign-in"))
    else:
        monkeypatch.setattr(main, "get_access_token", lambda **kw: calls.append(kw))
    api = client()
    for headers in [{}, {"authorization": "Bearer wrong"}, {"x-cron-secret": "wrong"}]:
        assert api.request(method, "/internal/resignin", headers=headers).status_code == 401
    assert calls == []
    response = api.request(method, "/internal/resignin?irrelevant=1", headers={"x-cron-secret": secret})
    assert response.status_code == 200 and response.json()["ok"]
    assert len(calls) == 1 and secret not in response.text and "access_token" not in response.text


def test_unconfigured_cron_is_disabled(monkeypatch):
    monkeypatch.delenv("CRON_SECRET", raising=False)
    monkeypatch.setattr(main, "get_access_token", lambda **kw: pytest.fail("Sign-in"))
    assert client().get("/internal/resignin").status_code == 404


def test_openapi_bounds_and_unique_operations():
    schema = main.create_app().openapi()
    schemas = schema["components"]["schemas"]
    assert schemas["HarmScore"]["properties"]["score"]["maximum"] == 100
    assert schemas["ScoreBatchResponse"]["properties"]["engine"]["enum"] == ["agent", "heuristic", "mixed"]
    assert schemas["AnalyzeTextRequest"]["properties"]["image_urls"]["maxItems"] == 4
    operations = [op["operationId"] for methods in schema["paths"].values() for op in methods.values()]
    assert len(operations) == len(set(operations))


def test_documented_examples_validate():
    import re
    from app.models import AnalyzeTextRequest, ScoreBatchRequest, ScoreRequest
    for model in [AnalyzeTextRequest, ScoreBatchRequest, ScoreRequest]:
        for example in model.model_json_schema()["examples"]:
            model.model_validate(example)
    readme = Path("README.md").read_text()
    for block in re.findall(r"```json\n(.*?)\n```", readme, re.S):
        AnalyzeTextRequest.model_validate_json(block)
    assert "`mixed`" in readme
    assert "--exclude='data/'" in readme and "--exclude='*.sqlite3*'" in readme
