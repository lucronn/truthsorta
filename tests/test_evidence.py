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


@pytest.mark.parametrize("reader", ["pdftotext", "mutool"])
def test_text_of_official_pdf_is_available_for_citation(monkeypatch, tmp_path, reader):
    import shutil
    executable = shutil.which(reader)
    if not executable:
        pytest.skip(f"{reader} is not installed")
    (tmp_path / reader).symlink_to(executable)
    monkeypatch.setenv("PATH", str(tmp_path))
    sentence = "The fixture agency documented the period and the population that its annual totals cover. " * 2
    stream = f"BT /F1 10 Tf 50 750 Td ({sentence}) Tj ET".encode()
    objects = [b"<< /Type /Catalog /Pages 2 0 R >>", b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
               b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 1600 800] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
               b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
               f"<< /Length {len(stream)} >>\nstream\n".encode() + stream + b"\nendstream"]
    data, offsets = bytearray(b"%PDF-1.4\n"), []
    for i, obj in enumerate(objects, 1):
        offsets.append(len(data))
        data.extend(f"{i} 0 obj\n".encode() + obj + b"\nendobj\n")
    start = len(data)
    data.extend(b"xref\n0 6\n0000000000 65535 f \n")
    data.extend("".join(f"{offset:010} 00000 n \n" for offset in offsets).encode())
    data.extend(f"trailer\n<< /Root 1 0 R /Size 6 >>\nstartxref\n{start}\n%%EOF".encode())
    monkeypatch.setattr(evidence, "public_bytes", lambda url: (url, "application/pdf", bytes(data)))
    doc = evidence.fetch_document("https://www.hud.gov/fixture.pdf", "Annual record", ["population"])
    assert sentence.strip() == doc.text
    with pytest.raises(ServiceError):
        evidence._pdf_text(b"not a PDF")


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


def test_each_claim_search_keeps_a_source_slot(monkeypatch):
    from app.free_review import ReviewPlan, evidence_queries
    from test_reader import direct_scopes

    claims = [f"Agency {i} reported a change." for i in range(7)]
    claims[3] = "The White House was built in 1792."
    plan = ReviewPlan(claims=claims, scope_tests=direct_scopes(claims), queries=["recent White House repairs", "agency data", "agency releases", "reported changes"],
                      no_verifiable_claim=False, needs_context=False, coverage_note="")
    queries = evidence_queries(plan)
    assert len(queries) == 11
    historical = "https://www.nps.gov/whho/planyourvisit/explore-the-northern-trail.htm"

    def search(query):
        if "1792" in query:
            return [{"href": historical, "title": "National Park Service"}]
        return [{"href": f"https://agency.gov/{queries.index(query)}/{i}", "title": "Agency"} for i in range(5)]

    def fetch(url, title, queries):
        return evidence.EvidenceDocument(url=url, title=title, text="Source passage", retrieved_at="2026-11-27")

    monkeypatch.setattr(evidence, "search_web", search)
    monkeypatch.setattr(evidence, "fetch_document", fetch)
    result = evidence.retrieve(queries)
    assert len(result.documents) == 12
    assert historical in [document.url for document in result.documents]
    assert all(any(f"/{i}/" in document.url for document in result.documents) for i in range(11) if i != 3)


def test_budget_retains_construction_passage_after_long_intro():
    paragraph = "Construction of the White House began in 1792 and was completed in 1800."
    text = "\n".join(["A paragraph about other landmarks. " * 20] * 8 + [paragraph])
    excerpt = evidence._excerpt(text, ["White House construction 1792"], limit=500)
    assert paragraph in excerpt and len(excerpt) <= 500


def test_shortening_cannot_splice_two_nonadjacent_passages_into_a_quote():
    first = "The agency recorded 1,234 removals of people in the fiscal-year population. "
    last = "The agency counted 345 removals in the following quarter, a different period. "
    original = first * 8 + ("Intermediate history about other departments. " * 140) + last * 8
    excerpt = evidence._excerpt(original, ["removals statistics"], limit=850)
    assert len(excerpt) <= 850
    for piece in evidence.source_passages(excerpt):
        assert piece in original
