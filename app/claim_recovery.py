"""Revisit the unresolved assertions on an existing public card, then publish a checked amendment."""
from __future__ import annotations

from datetime import datetime, timezone
import hashlib
import unicodedata

from pydantic import BaseModel, Field

from .archive_review import archive_images
from .cache import cache_key
from .card_review import content_hash, finalize_card, subject_hash, valid_final_review
from .claim_research_sources import sources_for_claims
from .claim_research_terra import resolve_claims
from .editorial import _post_date, _records
from .errors import ServiceError
from .evidence import EvidenceBundle
from .free_review import _stage
from .review_assertions import post_claim_indices
from .review_corrections import presidential_verdict
from .review_models import FactReview
from .review_quota import QUOTA_CODES, QuotaError
from .review_registry import input_key


POLICY = "terra-claim-research-v6"
FACTUAL = {"supported", "mixed", "disputed"}
LIMITS = {"future_outcome", "private_intent", "missing_scope", "insufficient_record"}


def _wording(value):
    return " ".join(unicodedata.normalize("NFC", value).split())


def claim_identity(body, fact, i):
    statement = _wording(fact.claims[i].claim)
    occurrence = sum(_wording(c.claim) == statement for c in fact.claims[:i])
    return cache_key("observed-claim", {}, (subject_hash(body), statement, occurrence))


def scan_candidates(store, item_ids=None):
    """Apply the public recap's attribution rules, binding each target to its raw saved review."""
    selected = set(item_ids) if item_ids is not None else None
    records = (_records(store) if selected is None else
               (row for item_id in sorted(selected) for row in _records(store, item_id)))
    for post, public, body in records:
        if not (_post_date(post) and public and public.publishable and public.has_post_claim):
            continue
        view = public.fact_check
        targets = sorted(i for i in post_claim_indices(body, view) if view.claims[i].verdict == "unverifiable")
        if not targets:
            continue
        try:
            saved = store.lookup(body)
        except ServiceError as error:
            if error.code != "review_content_changed":
                raise
            continue
        if not saved:
            continue
        key, previous = saved
        raw = previous.value
        eligible = tuple(i for i in targets if i < len(raw.claims) and
                         raw.claims[i].verdict in {"unverifiable", "opinion", "satire"})
        if eligible:
            yield body, key, previous.generation, raw, eligible


class Assessed(BaseModel):
    draft: FactReview
    outcomes: dict[int, str]
    error_code: str | None = None
    retry_after: float = 0
    materials: dict[int, list[str]] = Field(default_factory=dict)
    citation_context: dict[int, list[dict[str, str]]] = Field(default_factory=dict)


def _document_key(bundle):
    return [(d.url, hashlib.sha256(d.text.encode()).hexdigest()) for d in bundle.documents]


def _citation_context(draft, evidence, outcomes):
    """Supply the editor with the original document surrounding each proposed citation."""
    audits = {a.url: a.content_sha256 for a in draft.evidence_audit}
    contexts = {}
    for i, outcome in outcomes.items():
        if outcome not in FACTUAL:
            continue
        documents = {d.url: d for d in evidence[i].documents if hashlib.sha256(d.text.encode()).hexdigest() == audits.get(d.url)}
        context = []
        for q in draft.evidence_quotes:
            if q.claim_index != i or q.source_url not in documents:
                continue
            document = documents[q.source_url]
            start = document.text.find(q.quote)
            if start >= 0:
                context.append({"url": document.url, "title": document.title, "opening": document.text[:220],
                                "passage": document.text[max(0, start-200):start+len(q.quote)+200]})
        if context:
            contexts[i] = context
    return contexts


def _evaluate(store, session, body, fact, evidence, diagnostics, epoch):
    indexes = sorted(evidence)
    key = cache_key("terra-claim-assessment", {"policy": POLICY, "epoch": epoch,
                    "as_of": datetime.now(timezone.utc).date().isoformat()},
                    (subject_hash(body), content_hash(fact), [(i, _document_key(evidence[i])) for i in indexes]))

    def assess():
        actual_queries = {i: [entry["query"] for entry in diagnostics.get(i, {}).get("searches", [])
                              if entry.get("source") in {"discovery", "shared_discovery", "durable_cache", "session_cache"}]
                          for i in indexes}
        draft, metrics = resolve_claims(body, fact, evidence, cfg=getattr(session, "cfg", None),
                                       queries_by_index=actual_queries)
        outcomes, materials = {}, {}
        for i in indexes:
            status = metrics["statuses"].get(i)
            if status == "resolved" and draft.claims[i].verdict in FACTUAL:
                outcomes[i] = draft.claims[i].verdict
            elif status == "inconclusive":
                outcomes[i] = metrics.get("reasons", {}).get(i, "insufficient_record")
            elif status in {"no_documents", "context_retained"}:
                outcomes[i] = status
            else:
                outcomes[i] = "retry"
            if outcomes[i] in FACTUAL | LIMITS:
                materials[i] = metrics.get("documents_examined", {}).get(i, [])
        errors = list(metrics.get("errors", {}).values())
        error = max(errors, key=lambda e: (e.get("code") in QUOTA_CODES, e.get("retry_after") or 0), default={})
        return Assessed(draft=draft, outcomes=outcomes, materials=materials,
                        citation_context=_citation_context(draft, evidence, outcomes), error_code=error.get("code") or ("agent_invalid_response" if "retry" in outcomes.values() else None),
                        retry_after=float(error.get("retry_after") or 0))

    # Never turn a timeout or a malformed response into a durable evidentiary conclusion.
    return _stage(key, "terra-claim-assessment", Assessed, assess, store=store,
                  cache_when=lambda result: all(value != "retry" for value in result.outcomes.values()))


def _research(store, session, body, fact, indexes, epoch):
    initial = presidential_verdict(body, fact)
    diagnostics = {}
    saved = sources_for_claims(store, body, initial, indexes, session=session, archive_only=True,
                               diagnostics=diagnostics)
    first = _evaluate(store, session, body, initial, saved, diagnostics, epoch)
    seek = [i for i in indexes if first.outcomes.get(i) in {"no_documents", "insufficient_record", "missing_scope"}]
    if not seek:
        return first
    if first.error_code in QUOTA_CODES:
        # One model batch can finish while its neighbor reaches the shared rate limit.
        # Archive-only gaps still require the independent source lookup.
        first.outcomes.update({i: "retry" for i in seek})
        return first
    diagnostics = {}
    found = sources_for_claims(store, body, initial, seek, session=session,
                               force_discovery=True, diagnostics=diagnostics)
    extra = {i: bundle for i, bundle in found.items() if bundle.documents and
             _document_key(bundle) != _document_key(saved[i])}
    checked = first
    if extra:
        second = _evaluate(store, session, body, first.draft, extra, diagnostics, epoch)
        checked = Assessed(draft=second.draft, outcomes=first.outcomes | second.outcomes,
                           materials=first.materials | second.materials, citation_context=first.citation_context | second.citation_context,
                           error_code=second.error_code or first.error_code,
                           retry_after=max(second.retry_after, first.retry_after))
    # A partial or unavailable search may still furnish a valid decisive document.
    # Otherwise keep this claim eligible rather than recording a negative search result.
    contextual = {note.claim_index for note in initial.claim_research if note.rebuttal}
    for i in seek:
        searches = diagnostics.get(i, {}).get("searches", [])
        if checked.outcomes.get(i) in FACTUAL | {"future_outcome", "private_intent"}:
            continue
        for search in searches:
            if search.get("outcome") == "blocked":
                checked.outcomes[i] = "retry"
                checked.error_code = search.get("error_code") or "evidence_unavailable"
                checked.retry_after = max(checked.retry_after, search.get("retry_after") or 0)
        if (i in contextual and searches and checked.outcomes[i] in {"no_documents", "insufficient_record", "missing_scope"}
                and all(search.get("outcome") in {"empty", "documents"} for search in searches)):
            checked.outcomes[i] = "context_retained"
    return checked


def _source_refs(fact, index):
    return {(q.source_url, q.quote) for q in fact.evidence_quotes
            if q.claim_index == index and q.source_url in fact.claims[index].source_urls}


def allow_research_revision(body, prior, revised, indexes):
    """Each original assertion must survive. Pre-existing sourced verdicts retain their evidence."""
    if not valid_final_review(body, revised) or len(prior.claims) != len(revised.claims):
        return False
    if any(claim_identity(body, prior, i) != claim_identity(body, revised, i) for i in range(len(prior.claims))):
        return False
    if any(q.claim_index >= len(revised.claims) or q.source_url not in revised.claims[q.claim_index].source_urls
           for q in revised.evidence_quotes):
        return False
    new_positions = {claim_identity(body, revised, i): i for i in range(len(revised.claims))}
    public = post_claim_indices(body, revised)
    if any(new_positions.get(claim_identity(body, prior, i)) not in public for i in post_claim_indices(body, prior)):
        return False
    prior_audits = {a.url: a.content_sha256 for a in prior.evidence_audit if a.content_sha256}
    audits = {a.url: a.content_sha256 for a in revised.evidence_audit if a.content_sha256}
    # Only a targeted, previously unresolved finding that is now conclusively
    # sourced may supersede its old inconclusive citations. Preserve hashes for
    # every old source still in use, and for all untouched claims and findings.
    replaceable = {i for i, old in enumerate(prior.claims)
                   if i in indexes and old.verdict == "unverifiable" and revised.claims[i].verdict in FACTUAL}
    protected_urls = {u for i, claim in enumerate(prior.claims) if i not in replaceable for u in claim.source_urls}
    protected_urls.update(u for finding in prior.content_harm.findings for u in finding.source_urls)
    prior_urls = {u for claim in prior.claims for u in claim.source_urls}
    prior_urls.update(u for finding in prior.content_harm.findings for u in finding.source_urls)
    surviving_urls = {u for claim in revised.claims for u in claim.source_urls}
    surviving_urls.update(u for finding in revised.content_harm.findings for u in finding.source_urls)
    if any(audits.get(url) != prior_audits[url] for url in prior_urls & (protected_urls | surviving_urls) if url in prior_audits):
        return False
    for i, old in enumerate(prior.claims):
        pos = new_positions.get(claim_identity(body, prior, i))
        if pos is None:
            return False
        new = revised.claims[pos]
        if i not in replaceable:
            if (not _source_refs(prior, i) <= _source_refs(revised, pos)
                    or not set(old.source_urls) <= set(new.source_urls)
                    or any(audits.get(url) != prior_audits[url] for url in old.source_urls if url in prior_audits)):
                return False
        if i not in indexes or old.verdict in FACTUAL:
            if old.verdict != new.verdict:
                return False
        elif new.verdict in FACTUAL:
            quoted = {url for url, text in _source_refs(revised, pos) if len(text.strip()) >= 10}
            if not new.source_urls or not set(new.source_urls) <= audits.keys() & quoted:
                return False
        elif new.verdict != "unverifiable":
            return False
    return True


def _editor_sources(session, queries):
    documents, limitations = {}, []
    for query in queries:
        status = {}
        batch = session.discover(query, "direct", status=status)
        if status.get("outcome") == "blocked":
            code = status.get("error_code") or "evidence_unavailable"
            if code in QUOTA_CODES:
                raise QuotaError(code, status.get("retry_after") or 60)
            if not batch.documents:
                raise ServiceError(code)
        documents.update((doc.url, doc) for doc in batch.documents)
        limitations.extend(batch.limitations)
    return EvidenceBundle(documents=list(documents.values())[:12], limitations=list(dict.fromkeys(limitations))[:4])


class OutcomeMap(dict):
    """A card may publish successful findings while other claims still need a retry."""

    def __init__(self, outcomes, error_code=None, retry_after=0):
        super().__init__(outcomes)
        self.error_code = error_code
        self.retry_after = retry_after


def process_card(store, session, editor, body, key, generation, fact, indexes, *, ledger=None):
    indexes = tuple(sorted(set(indexes)))
    stale = dict.fromkeys(indexes, "superseded")
    try:
        current = store.lookup(body)
    except ServiceError as exc:
        if exc.code == "review_content_changed":
            return stale
        raise
    if (not current or (current[0], current[1].generation) != (key, generation)
            or input_key(store.observed(body.item_id)) != input_key(body)):
        return stale
    epoch = getattr(ledger, "evidence_epoch", "initial")
    work_key = cache_key("targeted-claim-draft", {"policy": POLICY, "epoch": epoch},
                         [subject_hash(body), key, generation, list(indexes)])
    checked = _stage(work_key, "targeted-claim-draft", Assessed,
                     lambda: _research(store, session, body, fact, indexes, epoch), store=store,
                     cache_when=lambda r: all(v != "retry" for v in r.outcomes.values()) and
                                          any(v in FACTUAL | LIMITS for v in r.outcomes.values()))
    eligible = {i for i, status in checked.outcomes.items() if status in FACTUAL | LIMITS}
    outcomes = OutcomeMap({i: checked.outcomes.get(i, "retry") for i in indexes},
                          checked.error_code, checked.retry_after)
    if not eligible:
        return outcomes

    prior = presidential_verdict(body, fact)
    from .claim_research_legacy import prepare_editor_evidence
    hydrated, initial_documents, legacy = prepare_editor_evidence(
        body, checked.draft, session, max_fetches=8 if session is not None else 0)
    if legacy['unresolved_sources']:
        return OutcomeMap({i: 'retry' if i in eligible else outcome for i, outcome in outcomes.items()},
                          'evidence_unavailable', 60)
    amendment = {"policy": POLICY, "original_claim_indexes": sorted(eligible),
                 "outcomes": checked.outcomes, "documents_examined": checked.materials,
                 "citation_context": checked.citation_context,
                 "legacy_evidence": legacy,
                 "original_target_findings": {i: prior.claims[i].model_dump() for i in sorted(eligible)},
                 "instruction": "Review this amendment to a published card. Check that each cited passage "
                 "actually establishes the speaker, event, date, population and scope. Retain every existing "
                 "assertion verbatim, including scope and qualifiers. Leave settled verdicts and their "
                 "sources, quotes and audits intact. Check the cited passages in their supplied document context. "
                 "When revising, keep each existing original_index and its wording. Request another search only "
                 "if it can materially change a claim. A statement of intent does not establish its outcome. "
                 "Where a proposed change overstates the evidence, restore that claim's original finding "
                 "and retain other independently supported amendments. Partial approval is allowed. "
                 "Use only supplied real source passages for citations. Where evidence falls short, describe "
                 "the specific limit. Approve sound work as-is."}
    final = finalize_card(body, hydrated, store, ask=editor.ask if editor is not None else None,
                          load_images=lambda subject: archive_images(store, subject), amendment=amendment,
                          research=(lambda queries: _editor_sources(session, queries)) if session is not None else None,
                          amendment_check=lambda result: allow_research_revision(body, prior, result, eligible),
                          initial_documents=initial_documents, restoration_prior=prior)
    if (not allow_research_revision(body, prior, final, eligible) or
            final.final_review.draft_hash != content_hash(hydrated)):
        return {i: "retry" if i in eligible else outcome for i, outcome in outcomes.items()}
    if not store.publish_supplement(body, key, generation, final):
        return stale
    positions = {claim_identity(body, final, i): i for i in range(len(final.claims))}
    for i in eligible:
        new = final.claims[positions[claim_identity(body, prior, i)]]
        if new.verdict in FACTUAL:
            outcomes[i] = new.verdict
        elif new != hydrated.claims[i] and outcomes[i] in FACTUAL | LIMITS:
            # Sol changed or rejected the proposed finding. Do not report the
            # discarded model's specific reason as independently approved.
            final_note = next((n for n in final.claim_research if n.claim_index == positions[claim_identity(body, prior, i)]), None)
            outcomes[i] = "insufficient_record" if final_note and final_note.status == "inconclusive" else "retry"
        elif outcomes[i] in FACTUAL:
            outcomes[i] = "insufficient_record"
    return outcomes
