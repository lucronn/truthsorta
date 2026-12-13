import { createContext, useContext, useId, type ReactNode } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { safeUrl } from './text';
import type { FactReview, Source } from './types';

function documentKey(href: string) {
  const url = new URL(href);
  if (!/^#[!/]/.test(url.hash)) url.hash = '';
  return url.href;
}

interface Selection { claims: number[]; findings: number[] }

function sourceIndex(fact: FactReview, selection?: Selection, extra: Source[] = []) {
  const documents = new Map<string, Source>();
  function add(raw: string, title?: string) {
    const url = safeUrl(raw);
    if (!url) return;
    const key = documentKey(url);
    if (documents.has(key)) return;
    const saved = fact.sources.find(source => safeUrl(source.url) && documentKey(safeUrl(source.url)!) === key);
    documents.set(key, {url, title: title?.trim() || saved?.title.trim() || new URL(url).hostname});
  }
  const claims = selection?.claims ?? fact.claims.map((_, i) => i);
  const findings = selection?.findings ?? fact.content_harm.findings.map((_, i) => i);
  for (const index of claims) {
    const rebuttal = fact.claim_research?.find(check => check.claim_index === index)?.rebuttal;
    if (rebuttal?.baseline) add(rebuttal.baseline.source_url, rebuttal.baseline.title);
    rebuttal?.counter_context.forEach(point => add(point.source_url, point.title));
  }
  for (const index of claims) {
    fact.claims[index]?.source_urls.forEach(url => add(url));
    fact.evidence_quotes?.filter(quote => quote.claim_index === index).forEach(quote => add(quote.source_url));
  }
  for (const index of findings) fact.content_harm.findings[index]?.source_urls.forEach(url => add(url));
  if (!selection) fact.sources.forEach(source => add(source.url, source.title));
  extra.forEach(source => add(source.url, source.title));
  return [...documents.values()];
}

const Sources = createContext<{id: string; documents: Source[]} | null>(null);

export function SourceProvider({fact, selection, extra, children}: {
  fact?: FactReview | null; selection?: Selection; extra?: Source[]; children: ReactNode;
}) {
  const id = useId();
  return <Sources.Provider value={{id, documents: fact ? sourceIndex(fact, selection, extra) : []}}>{children}</Sources.Provider>;
}

export function SourceRefs({urls}: {urls: string[]}) {
  const source = useContext(Sources);
  if (!source) return null;
  const keys = new Set(urls.map(safeUrl).filter((url): url is string => !!url).map(documentKey));
  const references = source.documents.flatMap((doc, index) => keys.has(documentKey(doc.url)) ? [{doc, index}] : []);
  if (!references.length) return null;
  return <sup className="source-refs">{references.map(({doc, index}) =>
    <button type="button" key={doc.url} title={doc.title} aria-label={`Source ${index + 1}: ${doc.title}`} onClick={() => {
      const link = document.getElementById(`${source.id}-source-${index}`);
      const details = link?.closest('details');
      if (details) details.open = true;
      link?.focus({preventScroll: true});
      link?.scrollIntoView({block: 'nearest'});
    }}>[{index + 1}]</button>)}</sup>;
}

export function SourceList({visible = 3}: {visible?: number}) {
  const source = useContext(Sources);
  if (!source?.documents.length) return null;
  const entries = source.documents.map((doc, index) => {
    const url = new URL(doc.url);
    const host = url.hostname.replace(/^www\./, '');
    const meta = [host === 'trumpstruth.org' && /^\/statuses\/\d+\/?$/.test(url.pathname) ? 'Original statement' : '',
      doc.title.toLowerCase().replace(/^www\./, '') === host ? '' : host].filter(Boolean).join(' · ');
    return <li key={doc.url}>
      <a id={`${source.id}-source-${index}`} href={doc.url} target="_blank" rel="noreferrer">
        {doc.title}<ArrowUpRight size={14} aria-hidden="true" />
      </a>
      {meta && <small>{meta}</small>}
    </li>;
  });
  return <section className="review-sources" aria-label="Sources">
    <h4>Sources ({entries.length})</h4>
    <ol>{entries.slice(0, visible)}</ol>
    {entries.length > visible && <details><summary>Show {entries.length - visible} more {entries.length === visible + 1 ? 'source' : 'sources'}</summary>
      <ol start={visible + 1}>{entries.slice(visible)}</ol></details>}
  </section>;
}
