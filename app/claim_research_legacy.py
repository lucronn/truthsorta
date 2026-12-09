"""Prepare old citation metadata for an independent editorial recheck.

This helper does not publish, infer verdicts, or manufacture passage quotes.
The caller must keep the original saved review in history and require editorial
verification before committing any resulting amendment.
"""
from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor, as_completed
from contextlib import nullcontext
from contextvars import copy_context
import hashlib
import re
import time
from urllib.parse import urlsplit, urlunsplit

from .cache import cache_key
from .evidence import EvidenceDocument, fetch_document
from .errors import ServiceError
from .free_review import _stage
from .review_models import EvidenceAudit, FactReview, Source


def _digest(text):
    return hashlib.sha256(text.encode('utf-8')).hexdigest()


def _contains(text, quote):
    words = quote.split()
    return bool(words and re.search(r'\s+'.join(re.escape(word) for word in words), text))


def _normalized_url(url):
    """Normalize host case and default port without conflating paths or queries."""
    p = urlsplit(url)
    host = (p.hostname or '').lower()
    port = p.port
    netloc = host if port is None or (p.scheme.lower(), port) in {('https', 443), ('http', 80)} else f'{host}:{port}'
    return urlunsplit((p.scheme.lower(), netloc, p.path, p.query, p.fragment))


def prepare_editor_evidence(body, draft, session, *, max_fetches=8):
    """Return (candidate, real documents, diagnostics) without modifying the input.

    Only incomplete referenced citations are considered for retrieval. New
    audits and source titles come from actual retrieved page excerpts, never
    from model output. Old bound quotes and existing audits are immutable.
    Optional safe public fetches share the session store's stage cache; the
    caller must independently check passages before publishing the candidate.
    """
    if not 0 <= max_fetches <= 8:
        raise ValueError('max_fetches must be between 0 and 8')
    claim_urls = [(i, u) for i, claim in enumerate(draft.claims) for u in claim.source_urls]
    urls = list(dict.fromkeys([u for _, u in claim_urls] +
                              [u for finding in draft.content_harm.findings for u in finding.source_urls]))
    kept, removed = [], []
    for q in draft.evidence_quotes:
        if q.claim_index < len(draft.claims) and q.source_url in draft.claims[q.claim_index].source_urls:
            kept.append(q)
        else:
            removed.append(q)
    quotes_by_url = {url: [q.quote for q in kept if q.source_url == url] for url in urls}
    old_audits = {a.url: a for a in draft.evidence_audit}
    old_sources = {s.url: s for s in draft.sources}
    missing_quotes = [{'claim_index': i, 'url': u} for i, u in claim_urls
                      if draft.claims[i].verdict in {'supported', 'mixed', 'disputed'}
                      and not any(q.claim_index == i and q.source_url == u for q in kept)]
    need_quote = {entry['url'] for entry in missing_quotes}
    needed = [u for u in urls if u not in old_audits or u not in old_sources or u in need_quote]
    by_url = {u: [] for u in needed}
    if session is not None:
        lock = getattr(session, '_lock', None)
        with lock if lock is not None else nullcontext():
            docs = list(getattr(session, 'docs', ()))
        for doc in docs:
            if (isinstance(doc, EvidenceDocument) and doc.url in by_url and doc.kind == 'page'
                    and doc.text.strip() and doc.retrieved_at):
                by_url[doc.url].append(doc)

    def compatible(doc, url):
        audit = old_audits.get(url)
        return (doc.url == url and doc.kind == 'page' and bool(doc.text.strip()) and bool(doc.retrieved_at)
                and (not audit or (audit.content_sha256 == _digest(doc.text) and audit.kind == doc.kind))
                and all(_contains(doc.text, quote) for quote in quotes_by_url[url]))

    selected = {url: next((d for d in by_url[url] if compatible(d, url)), None) for url in needed}
    store = getattr(session, 'store', None) if session is not None else None
    failures = {}

    def stage_args(url):
        queries = sorted({draft.claims[i].claim for i, u in claim_urls if u == url})
        expected = old_audits.get(url)
        key = cache_key('legacy-source-document', {'version': 1},
                        {'url': _normalized_url(url), 'queries': queries,
                         'expected_sha256': expected.content_sha256 if expected else None})
        return key, queries

    # Recover every completed stage before allocating the limited fetch slots.
    # Failed stages in cooldown are skipped so later links cannot be starved.
    cooldown = set()
    if store is not None and needed:
        keys = {url: stage_args(url)[0] for url in needed if selected[url] is None}
        saved = store.read_many(list(keys.values()), EvidenceDocument, 'legacy-source-document')
        for url, key in keys.items():
            if key in saved and compatible(saved[key].value, url):
                selected[url] = saved[key].value
        with store._connection() as db:
            for url, key in keys.items():
                row = db.execute('SELECT retry_at,error_code FROM jobs WHERE key=?', (key,)).fetchone()
                if selected[url] is None and row and row['error_code'] and row['retry_at'] > time.time():
                    cooldown.add(url)
                    failures[url] = row['error_code']
    fetch_urls = [url for url in needed if selected[url] is None and url not in cooldown][:max_fetches]

    def fetch(url):
        key, queries = stage_args(url)
        def retrieve():
            document = fetch_document(url, url, queries)
            if not compatible(document, url):
                raise ServiceError('evidence_unavailable')
            return document
        document = _stage(key, 'legacy-source-document', EvidenceDocument, retrieve, store=store) if store is not None else retrieve()
        if not compatible(document, url):
            raise ServiceError('evidence_unavailable')
        return document

    if fetch_urls:
        with ThreadPoolExecutor(max_workers=min(3, len(fetch_urls)), thread_name_prefix='legacy-sources') as pool:
            futures = {pool.submit(copy_context().run, fetch, url): url for url in fetch_urls}
            for future in as_completed(futures):
                url = futures[future]
                try:
                    selected[url] = future.result()
                    if session is not None and callable(getattr(session, '_add', None)):
                        session._add(selected[url])
                except ServiceError as exc:
                    failures[url] = exc.code

    audits_added, sources_added = [], []
    for url in needed:
        chosen = selected[url]
        if chosen is None:
            continue
        if url not in old_audits and len(draft.evidence_audit) + len(audits_added) < 44:
            audits_added.append(EvidenceAudit(url=url, retrieved_at=chosen.retrieved_at,
                                              content_sha256=_digest(chosen.text), kind=chosen.kind))
        if url not in old_sources and chosen.title.strip() and len(draft.sources) + len(sources_added) < 12:
            sources_added.append(Source(url=url, title=chosen.title[:300]))
    unresolved_sources = [u for u in urls if u not in old_sources and u not in {s.url for s in sources_added}]
    unresolved_audits = [u for u in urls if u not in old_audits and u not in {a.url for a in audits_added}]
    updated = draft.model_copy(update={
        'sources': [*draft.sources, *sources_added],
        'evidence_quotes': kept,
        'evidence_audit': [*draft.evidence_audit, *audits_added],
        'final_review': None if removed or audits_added or sources_added else draft.final_review,
    })
    # An old invalid record with an unrecoverable source is reported, not fixed
    # with a fabricated title; caller must keep that original card unmodified.
    if not unresolved_sources:
        updated = FactReview.model_validate(updated.model_dump())
    diagnostics = {
        'orphan_quotes_removed': len(removed),
        'added_audits': [a.url for a in audits_added],
        'added_sources': [s.url for s in sources_added],
        'unavailable_urls': [u for u in needed if selected[u] is None and not by_url[u]],
        'incompatible_urls': [u for u in needed if selected[u] is None and by_url[u]],
        'unresolved_sources': unresolved_sources,
        'unresolved_audits': unresolved_audits,
        'missing_claim_quotes': missing_quotes,
        'fetch_failures': failures,
        'fetch_cooldown': sorted(cooldown),
        'fetch_deferred': [u for u in needed if selected[u] is None and u not in fetch_urls],
    }
    return updated, [selected[u] for u in needed if selected[u] is not None], diagnostics
