import { createContext, useContext, useId, useState, type ReactNode } from 'react';
import { ArrowUpRight, ChevronDown } from 'lucide-react';
import { isOriginalStatement, safeUrl } from './text';
import type { FactReview, Post, Source } from './types';
import './review-sources.css';

export { isOriginalStatement } from './text';

interface Selection { claims: number[]; findings: number[] }

interface SourceDocument extends Source {
  key: string;
  claims: Set<number>;
  findings: Set<string>;
  excerpts: Map<string, {text: string; url: string; claims: Set<number>}>;
  locations: Map<string, {url: string; title?: string}>;
}

function documentKey(href: string) {
  const url = new URL(href);
  // A section belongs to its document. A hash route can be the document itself.
  if (!/^#[!/]/.test(url.hash)) url.hash = '';
  url.search = url.search.slice(1).split('&').filter(field =>
    !/^utm_(?:source|medium|campaign|term|content)=/i.test(field)).join('&');
  return url.href;
}

const outlets = new Map([
  ['wwno.org', 'WWNO'], ['nasa.gov', 'NASA'], ['trumpstruth.org', 'Trump’s Truth'], ['truthsocial.com', 'Truth Social'],
]);

function sourceHost(url: URL) {
  return url.hostname.replace(/^www\./, '').replace(/\.$/, '');
}

export function publicationLabel(rawURL: string) {
  const href = safeUrl(rawURL);
  if (!href) return '';
  const host = sourceHost(new URL(href));
  return outlets.get(host) ?? host;
}

function sourceIndex(fact?: FactReview | null, selection?: Selection, extra: Source[] = []) {
  const documents = new Map<string, SourceDocument>();
  const titles = new Map<string, string>();
  for (const item of fact?.sources ?? []) {
    const url = safeUrl(item.url);
    const title = item.title?.trim();
    if (url && title && !titles.has(documentKey(url))) titles.set(documentKey(url), title);
  }
  function add(raw: string, title?: string) {
    const url = safeUrl(raw);
    if (!url) return;
    const key = documentKey(url);
    let doc = documents.get(key);
    if (!doc) {
      doc = {key, url, title: title?.trim() || titles.get(key) || publicationLabel(url),
        claims: new Set(), findings: new Set(), excerpts: new Map(), locations: new Map()};
      documents.set(key, doc);
    } else if (title?.trim() && doc.title === publicationLabel(doc.url)) doc.title = title.trim();
    const hash = new URL(url).hash;
    if (hash && !/^#[!/]/.test(hash) && hash !== new URL(doc.url).hash) {
      const label = title?.trim();
      const previous = doc.locations.get(hash);
      if (!previous || !previous.title && label && label !== doc.title) doc.locations.set(hash, {url, title: label !== doc.title ? label : undefined});
    }
    return doc;
  }
  const claims = selection?.claims ?? fact?.claims.map((_, i) => i) ?? [];
  const findings = selection?.findings ?? fact?.content_harm.findings.map((_, i) => i) ?? [];
  for (const index of claims) {
    const context = fact?.claim_research?.find(check => check.claim_index === index)?.rebuttal;
    if (context?.baseline) add(context.baseline.source_url, context.baseline.title)?.claims.add(index + 1);
    context?.counter_context.forEach(point => add(point.source_url, point.title)?.claims.add(index + 1));
  }
  for (const index of claims) {
    fact?.claims[index]?.source_urls.forEach(url => add(url)?.claims.add(index + 1));
  }
  for (const quote of fact?.evidence_quotes ?? []) {
    if (!claims.includes(quote.claim_index)) continue;
    const doc = add(quote.source_url);
    if (!doc) continue;
    doc.claims.add(quote.claim_index + 1);
    const text = quote.quote.trim();
    const key = text.replace(/\s+/g, ' ');
    if (text) {
      const excerpt = doc.excerpts.get(key);
      if (excerpt) excerpt.claims.add(quote.claim_index + 1);
      else doc.excerpts.set(key, {text, url: quote.source_url, claims: new Set([quote.claim_index + 1])});
    }
  }
  for (const index of findings) {
    const finding = fact?.content_harm.findings[index];
    if (finding) {
      const label = (finding.status === 'possible' ? 'possible ' : '') + finding.category.replaceAll('_', ' ');
      finding.source_urls.forEach(url => add(url)?.findings.add(label));
    }
  }
  // Older saved reviews can have a bibliography without per-claim or per-finding citations.
  if (!selection && !documents.size && !fact?.claim_research?.length && !fact?.evidence_quotes?.length) {
    fact?.sources.forEach(item => add(item.url, item.title));
  }
  extra.forEach(item => add(item.url, item.title));
  return [...documents.values()];
}

type OriginalItem = Pick<Post, 'id' | 'account' | 'content_text'>;
const Sources = createContext<{documents: SourceDocument[]; showClaims: boolean; originalItem?: OriginalItem} | null>(null);

export function SourceProvider({fact, selection, extra, originalItem, children}: {
  fact?: FactReview | null; selection?: Selection; extra?: Source[]; originalItem?: OriginalItem; children: ReactNode;
}) {
  return <Sources.Provider value={{documents: sourceIndex(fact, selection, extra), originalItem,
    showClaims: !!selection || (fact?.claims.length ?? 0) > 1 || !!fact?.content_harm.findings.length}}>{children}</Sources.Provider>;
}

function sameOriginal(doc: SourceDocument, item?: OriginalItem) {
  if (!item || !isOriginalStatement(doc.url)) return false;
  const url = new URL(doc.url);
  if (sourceHost(url) === 'truthsocial.com') {
    if (url.pathname.split('/').filter(Boolean).at(-1) !== item.id) return false;
  } else {
    const account = (item.account.acct || item.account.username || '').replace(/^@/, '').toLowerCase();
    if (account !== 'realdonaldtrump' && account !== 'realdonaldtrump@truthsocial.com') return false;
  }
  return [...doc.excerpts.values()].some(quote => item.content_text.includes(quote.text));
}

function claimLabel(claims: Set<number>) {
  return (claims.size === 1 ? 'Claim ' : 'Claims ') + [...claims].sort((a, b) => a - b).join(', ');
}

function documentAttribution(doc: SourceDocument, compact: boolean) {
  const outlet = publicationLabel(doc.url);
  const notes: string[] = [];
  const credited = doc.title.split(/\s+(?:[–—|·]|-)\s+/u).at(-1)?.toLowerCase() === outlet.toLowerCase();
  if (compact || !credited) notes.push(outlet);
  if (isOriginalStatement(doc.url)) notes.push(compact ? 'Wording only' : 'Original statement (wording only)');
  return notes.join(' · ');
}

function SourceEvidence({doc, showClaims}: {doc: SourceDocument; showClaims: boolean}) {
  const citations: string[] = [];
  if (showClaims && doc.claims.size) citations.push(claimLabel(doc.claims));
  if (doc.findings.size) citations.push((doc.findings.size === 1 ? 'Finding' : 'Findings') + ' (' + [...doc.findings].join(', ') + ')');
  if (!citations.length && !doc.excerpts.size && !doc.locations.size) return null;
  return <div className="source-evidence">
    {!!citations.length && <p className="source-citations">{citations.join(' · ')}</p>}
    {[...doc.excerpts].map(([key, quote]) => <figure key={key}>
      <blockquote cite={quote.url}>{quote.text}</blockquote>
      {quote.claims.size < doc.claims.size && <figcaption>{claimLabel(quote.claims)}</figcaption>}
    </figure>)}
    {[...doc.locations].map(([hash, location], index) => <a className="source-location" key={hash} href={location.url} target="_blank" rel="noreferrer">
      {location.title || (doc.locations.size === 1 ? 'Open cited section' : 'Open cited section ' + (index + 1))}<ArrowUpRight size={13} aria-hidden="true" />
    </a>)}
  </div>;
}

export function SourceList() {
  const source = useContext(Sources);
  const id = useId();
  const [expandedFor, setExpandedFor] = useState<string>();
  if (!source?.documents.length) return null;
  const item = source.originalItem?.id || '';
  const expanded = expandedFor === item;
  const excerptCount = source.documents.reduce((sum, doc) => sum + doc.excerpts.size, 0);
  const sections = source.documents.some(doc => doc.locations.size);
  const claims = source.showClaims && source.documents.some(doc => doc.claims.size);
  const findings = source.documents.some(doc => doc.findings.size);
  const label = excerptCount ? excerptCount + (excerptCount === 1 ? ' excerpt' : ' excerpts') : sections ? 'Cited sections'
    : claims && findings ? 'Cited claims and findings' : claims ? 'Cited claims' : findings ? 'Cited findings' : undefined;
  return <section className="review-sources review-bibliography" aria-label="Sources">
    <header><h3>Sources</h3>
      {label && <button type="button" className="source-toggle" aria-expanded={expanded} aria-controls={id}
        onClick={() => setExpandedFor(expanded ? undefined : item)}>{label}<ChevronDown size={15} aria-hidden="true" /></button>}
    </header>
    <ul role="list" id={id}>{source.documents.map((doc, index) => {
      const notesID = `${id}-notes-${index}`;
      const compact = sameOriginal(doc, source.originalItem);
      const notes = documentAttribution(doc, compact);
      return <li key={doc.key}>
        <div className="source-citation">
          <a className="source-document" href={doc.url} target="_blank" rel="noreferrer" title={compact ? doc.title : undefined} aria-describedby={notes ? notesID : undefined}>
            {compact ? 'Original statement' : doc.title}<ArrowUpRight size={14} aria-hidden="true" />
          </a>
          {notes && <span className="source-notes" id={notesID}>{notes}</span>}
        </div>
        {expanded && <SourceEvidence doc={doc} showClaims={source.showClaims} />}
      </li>;
    })}</ul>
  </section>;
}
