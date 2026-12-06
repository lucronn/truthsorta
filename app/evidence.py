"""Independent discovery and bounded, DNS-pinned public page retrieval."""
from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor, TimeoutError as FutureTimeout
from contextvars import copy_context
from datetime import datetime, timezone
from itertools import zip_longest
import http.client
import ipaddress
import math
import re
import shutil
import socket
import ssl
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from urllib.parse import urljoin, urlsplit, urlunsplit

import httpx
from lxml import html, etree
from pydantic import BaseModel, Field

from .budget import remaining
from .errors import ServiceError
from .settings import get_review_settings

_http_client = httpx.Client
_resolve = socket.getaddrinfo
_dns_pool = ThreadPoolExecutor(max_workers=4, thread_name_prefix="evidence-dns")


class EvidenceDocument(BaseModel):
    url: str
    title: str
    text: str = Field(max_length=9000)
    kind: str = "page"
    retrieved_at: str


class EvidenceBundle(BaseModel):
    documents: list[EvidenceDocument] = Field(default_factory=list, max_length=12)
    limitations: list[str] = Field(default_factory=list, max_length=4)


def public_target(url: str) -> tuple[str, str, int, list[str]]:
    try:
        if len(url) > 2048 or any(c.isspace() or ord(c) < 32 for c in url) or "\\" in url:
            raise ValueError
        parsed = urlsplit(url)
        host = parsed.hostname or ""
        port = parsed.port or (443 if parsed.scheme == "https" else 80)
        if parsed.scheme not in {"https", "http"} or parsed.username is not None or parsed.password is not None or port not in {80, 443}:
            raise ValueError
        if not host or host.rstrip(".").endswith((".local", ".internal", ".localhost")) or host.rstrip(".") == "localhost" or "%" in host:
            raise ValueError
        lookup = _dns_pool.submit(_resolve, host, port, type=socket.SOCK_STREAM)
        addresses = list(dict.fromkeys(row[4][0] for row in lookup.result(timeout=remaining(2))))
        if not addresses or any(not ipaddress.ip_address(address).is_global for address in addresses):
            raise ValueError
        return urlunsplit(parsed._replace(fragment="")), host, port, addresses
    except (ValueError, OSError, UnicodeError, FutureTimeout):
        raise ServiceError("evidence_unavailable") from None


class _PinnedHTTPS(http.client.HTTPSConnection):
    def __init__(self, host, port, address, timeout):
        super().__init__(host, port, timeout=timeout, context=ssl.create_default_context())
        self.address = address

    def connect(self):
        self.sock = socket.create_connection((self.address, self.port), timeout=self.timeout)
        self.sock = self._context.wrap_socket(self.sock, server_hostname=self.host)


class _PinnedHTTP(http.client.HTTPConnection):
    def __init__(self, host, port, address, timeout):
        super().__init__(host, port, timeout=timeout)
        self.address = address

    def connect(self):
        self.sock = socket.create_connection((self.address, self.port), timeout=self.timeout)


def _connection(url, host, port, address, timeout):
    kind = _PinnedHTTPS if url.startswith("https:") else _PinnedHTTP
    return kind(host, port, address, timeout)


def public_bytes(url: str, *, image=False) -> tuple[str, str, bytes]:
    """Do not reuse ambient cookies, proxies or credentials on public fetches."""
    deadline = time.monotonic() + remaining(7)
    allowed = {"image/png", "image/jpeg", "image/webp"} if image else {"text/html", "application/xhtml+xml", "text/plain", "application/pdf"}
    for _ in range(4):
        url, host, port, addresses = public_target(url)
        timeout = min(remaining(4), deadline - time.monotonic())
        if timeout <= 0:
            raise ServiceError("evidence_unavailable")
        connection = _connection(url, host, port, addresses[0], timeout)
        try:
            parsed = urlsplit(url)
            path = parsed.path or "/"
            if parsed.query:
                path += "?" + parsed.query
            connection.request("GET", path, headers={"User-Agent": "TruthSorta/1.0 (source verification)",
                                                     "Accept-Encoding": "identity", "Accept": ", ".join(sorted(allowed))})
            response = connection.getresponse()
            if response.status in {301, 302, 303, 307, 308}:
                location = response.getheader("Location")
                if not location:
                    raise ServiceError("evidence_unavailable")
                url = urljoin(url, location)
                continue
            mime = response.getheader("Content-Type", "").split(";")[0].strip().lower()
            encoding = response.getheader("Content-Encoding", "identity").lower()
            if response.status != 200 or mime not in allowed or encoding not in {"", "identity"}:
                raise ServiceError("evidence_unavailable")
            limit = 512 * 1024
            if mime == "application/pdf":
                limit = 12 * 1024 * 1024
            elif image or (host.endswith(".gov") and mime in {"text/html", "application/xhtml+xml"}):
                limit = 2 * 1024 * 1024
            length = response.getheader("Content-Length")
            if length and (not length.isdecimal() or int(length) > limit):
                raise ServiceError("evidence_unavailable")
            data = bytearray()
            while True:
                timeout = min(remaining(4), deadline - time.monotonic())
                if timeout <= 0:
                    raise ServiceError("evidence_unavailable")
                if connection.sock:
                    connection.sock.settimeout(timeout)
                chunk = response.read(min(16384, limit + 1 - len(data)))
                if not chunk:
                    break
                data.extend(chunk)
                if len(data) > limit:
                    raise ServiceError("evidence_unavailable")
            return url, mime, bytes(data)
        except (OSError, http.client.HTTPException, ValueError):
            raise ServiceError("evidence_unavailable") from None
        finally:
            connection.close()
    raise ServiceError("evidence_unavailable")


def source_passages(text: str, width: int = 350) -> list[str]:
    """Split into contiguous source passages. A blank line can separate nonadjacent excerpts."""
    chunks = []
    for block in text.split("\n\n"):
        words = " ".join(block.split())
        start = 0
        while len(words) - start > width:
            window = words[start:start + width]
            ends = [m.end() - 1 for m in re.finditer(r"[.!?]\s", window) if m.end() >= width // 2]
            cut = ends[-1] if ends else window.rfind(" ", 0, width - 10)
            cut = cut if cut >= 10 else width - 10
            chunks.append(words[start:start + cut].strip())
            start += cut
            while start < len(words) and words[start].isspace():
                start += 1
        if words[start:]:
            chunks.append(words[start:])
    return chunks


def rank_passages(parts: list[str], queries) -> list[int]:
    """Favor specific query terms and measurable data over agency boilerplate."""
    def terms(text):
        return {re.sub(r"(?:als?|ing|ed|s)$", "", word)
                for word in re.findall(r"[a-z0-9]{3,}", text.lower())}

    terms_by_query = [terms(q) for q in queries]
    words = [terms(p) for p in parts]
    weights = {w: math.log1p(len(parts) / (1 + sum(w in p for p in words)))
               for q in terms_by_query for w in q}
    numerical = any(re.search(r"statistic|rate\b|removals?|deport|total|percent|benchmark|figures?", q, re.I) for q in queries)
    def relevance(i):
        overlap = max((sum(weights[w] for w in q & words[i]) for q in terms_by_query), default=0)
        has_figure = bool(re.search(r"\b(?:\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?\s*(?:%|percent))", parts[i], re.I))
        return overlap * (1.7 if numerical and has_figure else 1)
    return sorted(range(len(parts)), key=relevance, reverse=True)


def _excerpt(text: str, queries: list[str], limit: int = 9000) -> str:
    blocks = ["\n".join(" ".join(line.split()) for line in block.splitlines() if line.strip())
              for block in text.split("\n\n")]
    normalized = "\n\n".join(block for block in blocks if block)
    if len(normalized) <= limit:
        return normalized
    parts = source_passages(text, max(20, min(350, limit)))
    keep, size = [], 0
    for index in rank_passages(parts, queries):
        length = len(parts[index]) + 2
        if size + length <= limit:
            keep.append(index)
            size += length
    return "\n\n".join(parts[i] for i in sorted(keep))


def _pdf_text(data: bytes) -> str:
    if not data.startswith(b"%PDF-"):
        raise ServiceError("evidence_unavailable")
    # Both readers run with the same limits and only receive local file paths.
    try:
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / "source.pdf"
            output = Path(directory) / "source.txt"
            source.write_bytes(data)
            poppler = shutil.which("pdftotext")
            command = ([poppler, "-q", "-enc", "UTF-8", str(source), str(output)] if poppler else
                       ["mutool", "draw", "-q", "-F", "txt", "-o", str(output), str(source)])
            memory_limit = "ulimit -v 524288 && " if sys.platform.startswith("linux") else ""
            subprocess.run(["/bin/sh", "-c", memory_limit + 'ulimit -t 4 && ulimit -f 4096 && exec "$@"',
                            "pdf-reader", *command],
                           stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                           check=True, timeout=remaining(5))
            if output.stat().st_size > 2 * 1024 * 1024:
                raise ServiceError("evidence_unavailable")
            return output.read_text(encoding="utf-8", errors="replace")
    except (OSError, subprocess.SubprocessError):
        raise ServiceError("evidence_unavailable") from None


def fetch_document(url: str, title: str, queries: list[str]) -> EvidenceDocument:
    final_url, mime, data = public_bytes(url)
    if mime == "application/pdf":
        text = _pdf_text(data)
    elif mime == "text/plain":
        text = data.decode("utf-8", errors="replace")
    else:
        try:
            root = html.fromstring(data, parser=html.HTMLParser(no_network=True))
            document_title = " ".join(root.xpath("string(//title)").split())
            if document_title and title in {url, urlsplit(url).hostname, urlsplit(final_url).hostname}:
                title = document_title
            for node in root.xpath("//script|//style|//noscript|//svg|//nav|//header|//footer|//form"):
                node.drop_tree()
            main = root.xpath("//article|//main")
            text = "\n".join((main[0] if main else root).itertext())
        except (ValueError, TypeError, etree.ParserError, etree.XMLSyntaxError):
            raise ServiceError("evidence_unavailable") from None
    text = _excerpt(text, queries)
    if len(text.strip()) < 100:
        raise ServiceError("evidence_unavailable")
    return EvidenceDocument(url=final_url, title=title[:300], text=text, retrieved_at=datetime.now(timezone.utc).isoformat())


def search_web(query: str) -> list[dict]:
    from ddgs import DDGS
    try:
        return DDGS(timeout=remaining(4)).text(query, max_results=5, backend="auto", region="us-en", safesearch="off")
    except Exception:
        raise ServiceError("evidence_unavailable") from None


def factcheck_lookup(query: str) -> list[EvidenceDocument]:
    key = get_review_settings().factcheck_key
    if not key:
        return []
    try:
        with _http_client(http2=False, follow_redirects=False, trust_env=False, timeout=remaining(4)) as client:
            response = client.get("https://factchecktools.googleapis.com/v1alpha1/claims:search",
                                  headers={"x-goog-api-key": key}, params={"query": query, "languageCode": "en", "pageSize": 3})
        if response.status_code != 200:
            raise ValueError
        documents = []
        for claim in response.json().get("claims", [])[:3]:
            for item in claim.get("claimReview", [])[:2]:
                url, _, _, _ = public_target(item["url"])
                publisher = item.get("publisher", {}).get("name", "Unknown publisher")
                text = (f"Human fact-check publisher: {publisher}\nClaim reviewed: {claim.get('text', '')}\n"
                        f"Claimant: {claim.get('claimant', 'Unknown')}\nClaim date: {claim.get('claimDate', 'Unknown')}\n"
                        f"Review date: {item.get('reviewDate', 'Unknown')}\nPublisher rating: {item.get('textualRating', 'Unknown')}\n"
                        "This record reports the publisher's assessment; check relevance and date before applying it to this item.")
                documents.append(EvidenceDocument(url=url, title=item.get("title", publisher)[:300], text=text[:9000],
                                                    kind="human_fact_check", retrieved_at=datetime.now(timezone.utc).isoformat()))
        return documents
    except (httpx.HTTPError, ValueError, KeyError, TypeError, AttributeError):
        raise ServiceError("evidence_unavailable") from None


def _priority(url: str) -> int:
    host = (urlsplit(url).hostname or "").lower()
    if host.endswith((".gov", ".edu", ".int")):
        return 0
    if any(host == domain or host.endswith("." + domain) for domain in
           ("reuters.com", "apnews.com", "factcheck.org", "politifact.com", "snopes.com", "bbc.com", "un.org", "adl.org")):
        return 1
    return 2


def retrieve(queries: list[str], *, allow_empty: bool = False) -> EvidenceBundle:
    if not queries:
        return EvidenceBundle()
    queries = list(dict.fromkeys(queries))[:12]
    ranked_links, factchecks, limitations = [], {}, []
    # Each callable gets its own deadline context. Each provider has a hard timeout.
    jobs = [("search", query) for query in queries]
    if get_review_settings().factcheck_key:
        jobs += [("factcheck", query) for query in queries[:2]]
    with ThreadPoolExecutor(max_workers=4) as pool:
        futures = [(kind, pool.submit(copy_context().run, search_web if kind == "search" else factcheck_lookup, query)) for kind, query in jobs]
        for kind, future in futures:
            try:
                rows = future.result()
                if kind == "factcheck":
                    for document in rows:
                        factchecks.setdefault(document.url, document)
                else:
                    links = {row["href"]: row["title"] for row in rows if row.get("href") and row.get("title")}
                    ranked_links.append(sorted(links.items(), key=lambda link: _priority(link[0])))
            except ServiceError:
                limitations.append("Some independent search or human fact-check lookups were unavailable; coverage is partial.")
    # Allocate a slot to each query before taking more results from any one.
    ordered = {}
    for group in zip_longest(*ranked_links):
        for link in group:
            if link:
                ordered.setdefault(*link)
    fetch_limit = 3 if len(queries) == 1 else 12
    documents = {}
    with ThreadPoolExecutor(max_workers=4) as pool:
        futures = [pool.submit(copy_context().run, fetch_document, url, title, queries)
                   for url, title in list(ordered.items())[:fetch_limit]]
        for future in futures:
            try:
                document = future.result()
                documents.setdefault(document.url, document)
            except ServiceError:
                limitations.append("Some source pages could not be read; snippets were not treated as verification.")
    for url, document in factchecks.items():
        documents.setdefault(url, document)
    if not documents:
        if allow_empty and not limitations:
            return EvidenceBundle()
        raise ServiceError("evidence_unavailable")
    limitations.append("Source coverage is bounded; retrieved page excerpts may omit relevant material. Check the original links.")
    return EvidenceBundle(documents=list(documents.values())[:12], limitations=list(dict.fromkeys(limitations))[:4])
