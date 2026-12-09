"""Reuse fetched source passages and discover narrowly targeted public records.

Create one SourceSession per cohort; its inverted index and query cache are shared
by calls. Discovery results are also stored in ResultCache for later retries.
"""
from __future__ import annotations

from collections import Counter, defaultdict
from dataclasses import replace
import json
import ipaddress
import math
import re
import threading
import time
from urllib.parse import urlsplit

from pydantic import ValidationError

from .cache import cache_key
from .evidence import EvidenceBundle, EvidenceDocument, retrieve
from .errors import ServiceError

_STOP = set('the and for that this with from have has had was were will would could should they their them about into than then what when where which who whose been being says said claim claims trump president presidential united states america american official record records report reports baseline counter oversight'.split())
_WORD = re.compile(r"[a-z0-9]{3,}")
_STATES = {'TX': 'texas', 'IA': 'iowa', 'CA': 'california', 'FL': 'florida', 'NY': 'york', 'GA': 'georgia', 'PA': 'pennsylvania', 'AZ': 'arizona', 'MI': 'michigan', 'WI': 'wisconsin', 'OH': 'ohio', 'AK': 'alaska', 'NV': 'nevada', 'NC': 'north carolina', 'SC': 'south carolina', 'NH': 'new hampshire', 'NM': 'new mexico', 'WA': 'washington', 'AL': 'alabama', 'IN': 'indiana', 'NV': 'nevada', 'NY': 'new york', 'MN': 'minnesota', 'IL': 'illinois', 'MO': 'missouri', 'MA': 'massachusetts', 'VA': 'virginia', 'MD': 'maryland', 'CT': 'connecticut', 'NJ': 'new jersey', 'OR': 'oregon', 'TN': 'tennessee', 'KY': 'kentucky', 'LA': 'louisiana', 'KS': 'kansas', 'OK': 'oklahoma', 'AR': 'arkansas', 'UT': 'utah', 'ID': 'idaho', 'ME': 'maine', 'VT': 'vermont', 'MT': 'montana', 'WY': 'wyoming', 'ND': 'north dakota', 'SD': 'south dakota', 'DE': 'delaware', 'HI': 'hawaii', 'RI': 'rhode island', 'WV': 'west virginia', 'MS': 'mississippi', 'CO': 'colorado', 'NE': 'nebraska'}
_KIND = 'claim-research-source-v2'
_ARCHIVE_KINDS = ('free-review-evidence', 'claim-follow-up', 'contextual-source-search', 'card-source-search', 'archive-source-search', _KIND)
_SELF = ('truthsocial.com', 'presidency.ucsb.edu', 'donaldjtrump.com', 'wikipedia.org', 'wiktionary.org', 'dictionary.com', 'imdb.com')


def _terms(text):
    terms = {w for w in _WORD.findall(text.lower()) if w not in _STOP}
    # Election tables use postal abbreviations, while claims spell out states.
    terms.update(term for m in re.findall(r"\b[A-Z]{2}\b", text) if m in _STATES for term in (_STATES[m], *_STATES[m].split()))
    if terms & {'vote', 'voted', 'votes', 'voting'}:
        terms.add('vote')
    if 'initial' in terms or 'advance' in terms:
        terms.update(('initial', 'advance'))
    # Match a rounded million-scale claim to a numeric table, without changing
    # the underlying passage or treating approximate equality as a verdict.
    for m in re.finditer(r"\b(\d{1,3}(?:,\d{3}){2,})\b", text):
        number = int(m.group(1).replace(',', ''))
        if number >= 1_000_000:
            terms.add('million_' + str(round(number / 1_000_000, 1)))
    for m in re.finditer(r"\b(\d+(?:\.\d+)?)\s+million\b", text, re.I):
        terms.add('million_' + str(round(float(m.group(1)), 1)))
    return terms


def _public_url(url):
    try:
        p = urlsplit(url)
        host = (p.hostname or '').lower().rstrip('.')
        if not host or host == 'localhost' or host.endswith(('.localhost', '.local', '.internal')):
            return False
        try:
            if not ipaddress.ip_address(host).is_global:
                return False
        except ValueError:
            pass
        return p.scheme in ('https', 'http') and p.username is None and p.password is None and p.port in (None, 80, 443) and not any(c.isspace() or ord(c) < 32 for c in url)
    except (ValueError, TypeError):
        return False


def _documents(value):
    """Extract only saved retrieved page text, never snippets or quote fragments."""
    if isinstance(value, list):
        for item in value:
            yield from _documents(item)
    elif isinstance(value, dict):
        if {'url', 'title', 'text', 'retrieved_at'} <= value.keys():
            try:
                doc = EvidenceDocument.model_validate({k: value[k] for k in ('url', 'title', 'text', 'retrieved_at', 'kind') if k in value})
                if doc.kind == 'page' and len(doc.text.strip()) >= 100 and _public_url(doc.url):
                    yield doc
            except (ValidationError, ValueError, TypeError):
                pass
        for child in value.values():
            if isinstance(child, (dict, list)):
                yield from _documents(child)


def _self_source(doc):
    host = (urlsplit(doc.url).hostname or '').lower()
    return any(host == d or host.endswith('.' + d) for d in _SELF)


def _enriched_claim(body, claim):
    """Supply nearby names, places and dates when an extracted claim is terse."""
    text = getattr(body, 'text', '') or ''
    context = getattr(body, 'context', '') or ''
    claim_terms = _terms(claim)
    sentences = re.split(r'(?<=[.!?])\s+|\n+', text)
    relevant = max(sentences, key=lambda s: len(_terms(s) & claim_terms), default='')
    # Neighboring sentences can resolve anaphora ("he", "the election").
    has_name = any(w.lower() not in {"he", "she", "they", "him", "her", "his", "their", "this", "that", "the", "a"} for w in re.findall(r"\b[A-Z][a-z]{2,}\b", claim))
    if not has_name and re.search(r'\b(?:he|she|they|him|her|his|their|this|that|the election)\b', claim, re.I):
        relevant = text[:1200]
    extras = []
    for source in (relevant, context):
        for match in re.finditer(r"\b(?:[A-Z][a-z]+(?:[’'-][A-Z]?[a-z]+)?(?:\s+[A-Z][a-z]+){0,2}|20\d{2})\b", source):
            value = match.group()
            if value.lower() not in claim.lower() and value.lower() not in _STOP and value.lower() not in {'author', 'posted', 'truth', 'post'}:
                extras.append(value)
    return (claim + ' ' + ' '.join(dict.fromkeys(extras))[:100]).strip()


def _subject_name(body, claim):
    """Resolve an explicitly named person, including a surname in nearby text."""
    pattern = r"\b([A-Z][a-z]{2,})\s+(?:[A-Z][a-z]{2,}\s+)?([A-Z][a-z]{2,})\b"
    names = re.findall(pattern, claim)
    if names:
        return names[0]
    proper = {w.lower() for w in re.findall(r"\b[A-Z][a-z]{2,}\b", claim)}
    candidates = [pair for pair in re.findall(pattern, getattr(body, 'text', '') or '')
                  if pair[1].lower() in proper and pair[0].lower() not in {'the', 'and', 'for'}]
    unique = list(dict.fromkeys(candidates))
    return unique[0] if len(unique) == 1 else None


def _name_matches(doc, name):
    if not name:
        return True
    words = set(_WORD.findall((doc.title + ' ' + doc.text).lower()))
    return all(part.lower() in words for part in name)


def _clearly_relevant(doc, claim, body, name):
    terms = _terms(_enriched_claim(body, claim))
    overlap = terms & _terms(doc.title + ' ' + doc.text)
    return len(overlap) >= 3 and len(overlap) / len(terms) >= .65 and _name_matches(doc, name)


def _queries(body, fact, index):
    claim = fact.claims[index].claim
    scope = next((s for s in getattr(fact, 'scope_tests', []) if s.claim_index == index), None)
    if scope and scope.missing:
        return [(scope.baseline_query, 'baseline'), (scope.counter_query, 'counter')]
    enriched = _enriched_claim(body, claim)
    words = re.findall(r"[\w][\w'-]*", enriched)
    core = ' '.join(w for w in words if w.lower() not in _STOP or w.lower() in {'will', 'would', 'should'})[:160]
    if not core:
        return []
    lower = enriched.lower()
    agency = ('site:congress.gov' if re.search(r'\b(?:congress|bill|legislation|senate|house)\b', lower) else
              'site:bls.gov' if re.search(r'\b(?:employment|unemployment|jobs|inflation|consumer price)\b', lower) else
              'site:ice.gov' if re.search(r'\b(?:deportation|deportations|removals|ice)\b', lower) else
              'site:whitehouse.gov' if re.search(r'\b(?:executive order|signed|proclamation)\b', lower) else
              'site:sos.iowa.gov' if re.search(r'\biowa\b', lower) and re.search(r'\b(?:elect|governor|vot)', lower) else '')
    # Legacy records often have no scope classification. Comparative or
    # qualitative superlatives require independent baseline and context.
    comparative = bool(re.search(r"\b(?:most|least|best|worst|greatest|biggest|highest|lowest|largest|smallest|unprecedented|never before|more than ever)\b", lower))
    future = bool(re.search(r"\b(?:will|would|going to|predicts?|expects?|plans?|intends?)\b", claim, re.I))
    if future:
        return [(f'{core} public record {agency}'.strip(), 'direct')]
    if comparative:
        return [(f'{core} historical data {agency}'.strip(), 'baseline'),
                (f'{core} independent analysis context'.strip(), 'counter')]
    return [(f'{core} {agency}'.strip(), 'direct'), (f'{core} official record', 'direct')]


class SourceSession:
    def __init__(self, store, *, cfg=None, max_searches_per_claim=2, seed_documents=(), max_archive_documents=30000):
        self.store, self.cfg = store, cfg
        self.max_searches_per_claim = max_searches_per_claim
        self.max_archive_documents = max_archive_documents
        self.docs = []
        self.index = defaultdict(set)
        self.queries = {}
        self._lock = threading.RLock()
        self._inflight = {}
        self._load()
        for doc in seed_documents:
            if isinstance(doc, EvidenceDocument) and doc.kind == "page" and _public_url(doc.url) and doc.text.strip():
                self._add(doc)

    def _add(self, doc):
        with self._lock:
            key = (doc.url, doc.text)
            if key in self._seen:
                return
            self._seen.add(key)
            n = len(self.docs)
            self.docs.append(doc)
            for term in _terms(doc.title + ' ' + doc.text):
                self.index[term].add(n)

    def _load(self):
        self._seen = set()
        with self.store._connection() as db:
            # Parse once per cohort, not once for each claim. Payloads can have
            # documents nested in research bundles as well as ordinary reviews.
            placeholders = ','.join('?' for _ in _ARCHIVE_KINDS)
            for row in db.execute(f'SELECT payload FROM results WHERE schema_version=1 AND kind IN ({placeholders}) AND length(payload) <= 2000000 ORDER BY completed_at DESC', _ARCHIVE_KINDS):
                if len(self.docs) >= self.max_archive_documents:
                    break
                try:
                    for doc in _documents(json.loads(row['payload'])):
                        self._add(doc)
                except (ValueError, TypeError):
                    continue

    def name_matches(self, doc, name, query=''):
        if _name_matches(doc, name):
            return True
        if not name:
            return True
        parsed = urlsplit(doc.url)
        host, path = (parsed.hostname or '').lower(), parsed.path.lower()
        # General IRS guidance can establish the provision without naming a voter.
        if host == 'www.irs.gov' and len(_terms(query) & _terms(doc.title + ' ' + doc.text) & {'tax', 'tips', 'overtime', 'seniors', 'social', 'deduction'}) >= 2:
            return True
        aliases = {name[0].lower()} | {'donald' if name[0].lower() == 'don' else name[0].lower(), 'thomas' if name[0].lower() == 'tom' else name[0].lower()}
        if ((host == 'clerk.house.gov' and path.startswith('/members/')) or host.endswith('.senate.gov')):
            words = set(_WORD.findall((doc.title + ' ' + doc.text).lower()))
            if name[1].lower() in words and aliases & words:
                return True
        roll = ((host == 'clerk.house.gov' and (path.startswith('/votes/') or path.startswith('/evs/'))) or
                (host == 'www.senate.gov' and path.startswith('/legislative/lis/roll_call_votes/')))
        if not roll:
            return False
        flat = ' '.join(doc.text.split())
        last = re.escape(name[1])
        rows = list(re.finditer(r'\b' + last + r'\b.{0,120}?\b(?:No|Nay|Yea|Aye)\b', flat, re.I))
        if len(rows) != 1:
            return False
        row = rows[0].group()
        # Identity must be supplied by a separate official member profile.
        # Its state must match the vote row, so same-surname members cannot
        # borrow each other's vote.
        firsts = {name[0].lower()} | {'donald' if name[0].lower() == 'don' else name[0].lower(), 'thomas' if name[0].lower() == 'tom' else name[0].lower()}
        with self._lock:
            candidates = set(self.index.get(name[1].lower(), ()))
            for n in candidates:
                profile = self.docs[n]
                p = urlsplit(profile.url)
                phost, ppath = (p.hostname or '').lower(), p.path.lower()
                if not ((phost == 'clerk.house.gov' and ppath.startswith('/members/')) or phost.endswith('.senate.gov')):
                    continue
                words = set(_WORD.findall((profile.title + ' ' + profile.text).lower()))
                if name[1].lower() not in words or not firsts & words:
                    continue
                for code, state in _STATES.items():
                    if (re.search(r'\b' + code + r'\b', row) or re.search(r'\b' + re.escape(state) + r'\b', row, re.I)) and (re.search(r'\b' + code + r'\b', profile.text) or re.search(r'\b' + re.escape(state) + r'\b', profile.text, re.I)):
                        return True
        return False

    def matching(self, query, limit=5, *, name=None):
        terms = _terms(query)
        if len(terms) < 2:
            return []
        with self._lock:
            scores = Counter()
            for term in terms:
                ids = self.index.get(term, ())
                weight = math.log(1 + (len(self.docs) + 1) / (len(ids) + 1))
                for n in ids:
                    scores[n] += weight
            result = []
            seen_urls = set()
            pool = [n for n, _ in scores.most_common(100)]
            if 'election' in terms and terms & {'presidential', 'votes', 'voting'}:
                # Primary election tables can use a different comparison year
                # and be outranked by thousands of current-year news excerpts.
                pool.extend(n for n in self.index.get('fec', ()) if n in scores and (urlsplit(self.docs[n].url).hostname or '').lower().endswith('fec.gov'))
            if name:
                pool.extend(n for n in self.index.get(name[1].lower(), ()) if n in scores and (urlsplit(self.docs[n].url).hostname or '').lower() == 'clerk.house.gov' and urlsplit(self.docs[n].url).path.lower().startswith('/members/'))
            candidates = [n for n in dict.fromkeys(pool) if not _self_source(self.docs[n]) and self.name_matches(self.docs[n], name, query)]
            def order(n):
                doc = self.docs[n]
                title = _terms(doc.title)
                host = (urlsplit(doc.url).hostname or '').lower()
                primary = host.endswith(('.gov', '.mil'))
                agency = (bool({'bea', 'fec', 'irs', 'bls', 'gao', 'ice'} & terms & (title | _terms(doc.text))) or
                          bool(host.endswith('fec.gov') and 'election' in terms and terms & {'presidential', 'votes', 'voting'}) or
                          bool(host.endswith('bea.gov') and 'gdp' in terms))
                return (agency and primary, primary, len(terms & title), scores[n])
            ordered = sorted(candidates, key=order, reverse=True)
            for n in ordered[:40]:
                doc = self.docs[n]
                if doc.url in seen_urls:
                    continue
                overlap = terms & _terms(doc.title + ' ' + doc.text)
                is_vote = name and 'vote' in terms and 'vote' in _terms(doc.text) and self.name_matches(doc, name, query)
                host = (urlsplit(doc.url).hostname or '').lower()
                is_identity = bool(name and 'vote' in terms and host == 'clerk.house.gov' and urlsplit(doc.url).path.lower().startswith('/members/') and self.name_matches(doc, name, query))
                is_policy = bool(host == 'www.irs.gov' and 'vote' in terms and len(terms & _terms(doc.title + ' ' + doc.text) & {'tax', 'tips', 'overtime', 'seniors', 'social', 'deduction'}) >= 2)
                if is_vote or is_identity or is_policy or (len(overlap) >= 3 and len(overlap) / len(terms) >= .30) or (len(overlap) == 2 and len(overlap) / len(terms) >= .65):
                    result.append(doc)
                    seen_urls.add(doc.url)
                    if len(result) == limit:
                        break
            return result

    def discover(self, query, role, *, status=None):
        """Run or share one discovery; transient and empty results are retriable."""
        key = cache_key(_KIND, {'role': role, 'version': 1}, query.casefold())
        meta = {'source': None, 'outcome': None, 'error_code': None, 'retry_after': None}
        with self._lock:
            if key in self.queries:
                bundle = self.queries[key]
                meta.update(source='session_cache', outcome='documents' if bundle.documents else 'empty')
                if status is not None:
                    status.update(meta)
                return bundle
            event = self._inflight.get(key)
            owner = event is None
            if owner:
                event = self._inflight[key] = threading.Event()
        if not owner:
            if event.wait(timeout=60):
                with self._lock:
                    bundle = event.bundle
                    meta.update(event.meta)
                # Distinguish a shared completed search from a fresh network call.
                if meta['source'] == 'discovery':
                    meta['source'] = 'shared_discovery'
            else:
                bundle = EvidenceBundle(limitations=['Source lookup is pending.'])
                meta.update(source='pending', outcome='blocked', error_code='cache_busy', retry_after=1.0)
            if status is not None:
                status.update(meta)
            return bundle
        try:
            try:
                bundle = self._discover_owned(key, query, role, meta)
            except ServiceError as exc:
                meta.update(source='failed', outcome='blocked', error_code=exc.code, retry_after=float(getattr(exc, 'retry_after', 60)))
                bundle = EvidenceBundle(limitations=['Source lookup was unavailable.'])
            if status is not None:
                status.update(meta)
            return bundle
        finally:
            with self._lock:
                # Even empty or failed results are shared with concurrent waiters,
                # but never retained in the session as successful cached results.
                event.bundle = locals().get('bundle', EvidenceBundle(limitations=['Source lookup was unavailable.']))
                event.meta = dict(meta)
                self._inflight.pop(key, None)
                event.set()

    def _retry_delay(self, key, state):
        with self.store._connection() as db:
            row = db.execute('SELECT retry_at, lease_until FROM jobs WHERE key=?', (key,)).fetchone()
        if not row:
            return 1.0
        when = row['retry_at'] if state == 'backoff' else row['lease_until']
        return max(1.0, float(when) - time.time())

    def _discover_owned(self, key, query, role, meta):
        saved = self.store.read_many([key], EvidenceBundle, _KIND).get(key)
        if saved:
            meta['source'] = 'durable_cache'
            bundle = saved.value
        else:
            claim = self.store.claim_many([key])[key]
            if claim.state == 'ready':
                meta['source'] = 'durable_cache'
                bundle = self.store.read_many([key], EvidenceBundle, _KIND)[key].value
            elif claim.state != 'owned':
                meta.update(source='pending', outcome='blocked',
                            error_code=claim.error_code or 'cache_busy',
                            retry_after=self._retry_delay(key, claim.state))
                return EvidenceBundle(limitations=['Source lookup is pending or temporarily unavailable.'])
            else:
                meta['source'] = 'discovery'
                try:
                    if self.cfg is not None:
                        from .contextual_rebuttal import _search_role
                        cfg = replace(self.cfg, model='gpt-6.1-terra') if self.cfg.provider == 'openai_fallback' else self.cfg
                        bundle = _search_role(query, cfg, role, fast=True)
                    else:
                        bundle = retrieve([query], allow_empty=True)
                    bundle = EvidenceBundle(documents=[d for d in bundle.documents if d.kind == 'page' and _public_url(d.url)], limitations=bundle.limitations)
                    partial = any('unavailable' in n.lower() or 'could not be read' in n.lower() for n in bundle.limitations)
                    if partial:
                        self.store.fail(claim, 'evidence_unavailable')
                        meta.update(source='failed', outcome='blocked', error_code='evidence_unavailable', retry_after=60.0)
                    elif bundle.documents:
                        self.store.complete(claim, bundle, _KIND)
                    else:
                        # A completed empty result is not evidence of an enduring
                        # absence. Permit a new attempt in this or a later session.
                        self.store.release(claim)
                except ServiceError as exc:
                    self.store.fail(claim, exc.code, retry_delay=float(getattr(exc, 'retry_after', 60)))
                    meta.update(source='failed', outcome='blocked', error_code=exc.code, retry_after=float(getattr(exc, 'retry_after', 60)))
                    return EvidenceBundle(limitations=['Source lookup was unavailable.'])
                finally:
                    self.store.release(claim)
        if meta['outcome'] is None:
            meta['outcome'] = 'documents' if bundle.documents else 'empty'
        with self._lock:
            if meta['outcome'] == 'documents':
                self.queries[key] = bundle
            for doc in bundle.documents:
                self._add(doc)
        return bundle


def sources_for_claims(store, body, fact, indexes, *, session=None, archive_only=False, force_discovery=False, diagnostics=None):
    """Return fetched, topic-matched source passages keyed by claim index."""
    session = session or SourceSession(store)
    result = {}
    for index in indexes:
        if index < 0 or index >= len(fact.claims):
            continue
        claim = fact.claims[index].claim
        name = _subject_name(body, claim)
        routes = [(q, role) for q, role in _queries(body, fact, index) if q]
        searched = []
        docs, notes = [], []
        seen = set()
        def add(items):
            for doc in items:
                if doc.url not in seen:
                    docs.append(doc)
                    seen.add(doc.url)
        archive_queries = [_enriched_claim(body, claim)]
        archive_queries.extend(q for q, role in routes if role != 'direct')
        for archive_query in archive_queries:
            add([d for d in session.matching(archive_query, name=name) if not _self_source(d) and session.name_matches(d, name, archive_query)])
        # Run each scope route independently even when archive evidence exists:
        # counter-context must not be lost to the baseline search.
        scoped = any(role != 'direct' for _, role in routes)
        if not archive_only and (scoped or force_discovery or len(docs) < 2 or len(_terms(claim)) < 3):
            old_docs = docs
            if force_discovery:
                docs, seen = [], set()
            for query, role in routes[:session.max_searches_per_claim]:
                search_status = {}
                bundle = session.discover(query, role, status=search_status)
                relevant = [d for d in bundle.documents if not _self_source(d) and session.name_matches(d, name, query) and len(_terms(query) & _terms(d.title + ' ' + d.text)) >= 2]
                searched.append({'query': query, 'role': role, 'documents': len(bundle.documents), 'relevant_documents': len(relevant), 'limitations': list(bundle.limitations), **search_status})
                add(relevant)
                notes.extend(bundle.limitations)
                if role == 'direct' and search_status.get('outcome') == 'documents' and any(_clearly_relevant(d, claim, body, name) for d in relevant):
                    break
            if force_discovery:
                add(old_docs)
        result[index] = EvidenceBundle(documents=docs[:12], limitations=list(dict.fromkeys(notes))[:4])
        if diagnostics is not None:
            diagnostics[index] = {'searches': searched, 'archive_queries': archive_queries, 'documents': len(docs), 'limitations': list(dict.fromkeys(notes))}
    return result
