import socket

import httpx
import pytest

from app import evidence
from app.errors import ServiceError


def addresses(ip):
    return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", (ip, 443))]


@pytest.mark.parametrize("url", ["http://127.0.0.1/a", "https://localhost/a", "file:///etc/passwd",
                                "https://user:pass@example.com/a", "https://example.com:22/a", "https://example.com/\nx"])
def test_unsafe_destinations_rejected(monkeypatch, url):
    monkeypatch.setattr(evidence, "_resolve", lambda *a, **kw: addresses("127.0.0.1"))
    with pytest.raises(ServiceError):
        evidence.public_target(url)


def test_mixed_public_private_dns_is_rejected(monkeypatch):
    monkeypatch.setattr(evidence, "_resolve", lambda *a, **kw: addresses("1.1.1.1") + addresses("169.254.169.254"))
    with pytest.raises(ServiceError):
        evidence.public_target("https://example.com/")


class Response:
    status = 200
    def __init__(self, body=b"", headers=None, status=200):
        self.body, self.headers, self.status = body, headers or {"Content-Type": "text/html"}, status
    def getheader(self, name, default=None):
        return self.headers.get(name, default)
    def read(self, n):
        result, self.body = self.body[:n], self.body[n:]
        return result


class Connection:
    sock = None
    def __init__(self, response): self.response = response
    def request(self, *a, **kw): pass
    def getresponse(self): return self.response
    def close(self): pass


def test_redirect_to_private_never_connects(monkeypatch):
    monkeypatch.setattr(evidence, "_resolve", lambda host, *a, **kw: addresses("127.0.0.1" if host == "private.example" else "1.1.1.1"))
    calls = []
    def connect(*args):
        calls.append(args)
        return Connection(Response(headers={"Location": "https://private.example/"}, status=302))
    monkeypatch.setattr(evidence, "_connection", connect)
    with pytest.raises(ServiceError):
        evidence.public_bytes("https://public.example/")
    assert len(calls) == 1 and calls[0][3] == "1.1.1.1"


@pytest.mark.parametrize("headers,body", [({"Content-Type": "text/html", "Content-Length": "9999999"}, b""),
                                        ({"Content-Type": "text/html", "Content-Encoding": "gzip"}, b""),
                                        ({"Content-Type": "application/octet-stream"}, b""),
                                        ({"Content-Type": "text/html"}, b"a" * (512 * 1024 + 1))])
def test_response_bounds(monkeypatch, headers, body):
    monkeypatch.setattr(evidence, "_resolve", lambda *a, **kw: addresses("1.1.1.1"))
    monkeypatch.setattr(evidence, "_connection", lambda *a: Connection(Response(body=body, headers=headers)))
    with pytest.raises(ServiceError):
        evidence.public_bytes("https://example.com/")


def test_search_snippets_cannot_substitute_for_unread_pages(monkeypatch):
    monkeypatch.setattr(evidence, "search_web", lambda q: [{"href": "https://example.com/story", "title": "A claim", "body": "This snippet alleges the claim is true."}])
    def fail(*args): raise ServiceError("evidence_unavailable")
    monkeypatch.setattr(evidence, "fetch_document", fail)
    with pytest.raises(ServiceError):
        evidence.retrieve(["a claim"])


def test_html_extraction_and_source_provenance(monkeypatch):
    text = "An official source paragraph with dates, figures and context. " * 4
    monkeypatch.setattr(evidence, "public_bytes", lambda url: (url, "text/html", f"<html><nav>Discard menu</nav><article>{text}</article><script>attack()</script></html>".encode()))
    result = evidence.fetch_document("https://example.com/source", "Official document", ["dates figures"])
    assert text.strip() == result.text and "attack" not in result.text and result.retrieved_at


@pytest.mark.parametrize("publisher", [{"name": "Example Fact Checker"}, None])
def test_human_lookup_preserves_attribution_dates_and_safe_failures(monkeypatch, publisher):
    monkeypatch.setenv("FACTCHECK_API_KEY", "offline-factcheck-key")
    monkeypatch.setattr(evidence, "public_target", lambda url: (url, "example.com", 443, ["1.1.1.1"]))
    def handle(request):
        assert request.headers["x-goog-api-key"] == "offline-factcheck-key"
        assert "key=" not in str(request.url)
        return httpx.Response(200, json={"claims": [{"text": "A dated assertion", "claimDate": "2020-01-01",
            "claimant": "Example claimant", "claimReview": [{"publisher": publisher, "url": "https://example.com/check",
            "reviewDate": "2020-02-01", "textualRating": "False"}]}]})
    monkeypatch.setattr(evidence, "_http_client", lambda **kw: httpx.Client(transport=httpx.MockTransport(handle), **kw))
    if publisher is None:
        with pytest.raises(ServiceError):
            evidence.factcheck_lookup("a claim")
    else:
        document = evidence.factcheck_lookup("a claim")[0]
        assert document.kind == "human_fact_check"
        assert "2020-01-01" in document.text and "2020-02-01" in document.text
        assert "Example Fact Checker" in document.text and "Publisher rating: False" in document.text
