import { useId } from 'react';
import { ArrowUpRight, ChevronRight } from 'lucide-react';
import { safeUrl } from './api';
import { modalTrigger } from './useModal';
import { categoryName } from './passageAnnotations';
import { factualityColor } from './severity';
import { anchoredEvidenceRanges, cleanText } from './text';
import type { FactReview, Post, Review, ReviewEntry, Source } from './types';

const claimLabels = { supported: 'Confirmed detail', mixed: 'Evidence is mixed', disputed: 'Correction' } as const;
const confidence = { high: 2, medium: 1, low: 0 };

function sourceLinks(urls: string[], sources: Source[]) {
  const links = new Map<string, string>();
  for (const url of urls) {
    const href = safeUrl(url);
    if (!href || links.has(href)) continue;
    const title = sources.find(source => safeUrl(source.url) === href)?.title.trim();
    links.set(href, title || new URL(href).hostname.replace(/^www\./, ''));
    if (links.size === 2) break;
  }
  return [...links];
}

export function factBrief(fact: FactReview, review?: Review) {
  const points = new Map(review?.harm_composition?.contributions?.map(claim => [claim.claim_index, claim.base_points]));
  const checked = fact.claims.flatMap((claim, index) => {
    if (!fact.sources_checked || claim.verdict === 'unverifiable' || claim.verdict === 'opinion' || claim.verdict === 'satire') return [];
    const links = sourceLinks(claim.source_urls, fact.sources);
    const report = cleanText(claim.explanation).trim();
    if (!links.length || !report) return [];
    const score = points.get(index);
    return [{index, report, links, score, verdict: claim.verdict, priority: score ?? (claim.verdict === 'disputed' ? 20 : claim.verdict === 'mixed' ? 10 : 0)}];
  }).sort((a, b) => b.priority - a.priority || a.index - b.index);
  const hasCheckableClaim = (claim: FactReview['claims'][number]) => claim.verdict !== 'opinion' && claim.verdict !== 'satire';
  const unresolved = fact.claims.filter(hasCheckableClaim).length - checked.length;
  const seen = new Set<string>();
  const shown = checked.filter(({report}) => {
    if (seen.has(report)) return false;
    seen.add(report);
    return true;
  }).slice(0, 2);
  return {shown, unresolved};
}

function rhetoricBrief(post: Post, fact: FactReview) {
  const text = cleanText(post.content_text);
  const identified = fact.content_harm.findings.flatMap(finding => {
    if (finding.status !== 'identified') return [];
    const report = cleanText(finding.explanation).trim();
    if (!report) return [];
    if (finding.evidence_from === 'image') return fact.content_harm.images_assessed ? [{finding, report, quote: ''}] : [];
    const [range] = anchoredEvidenceRanges(text, finding.excerpt);
    return range ? [{finding, report, quote: range[1] - range[0] <= 120 ? text.slice(...range) : ''}] : [];
  });
  return identified.sort((a, b) => confidence[b.finding.confidence] - confidence[a.finding.confidence])[0];
}

function Citations({ links }: { links: ReturnType<typeof sourceLinks> }) {
  return <ul className="actual-truth-sources" aria-label="Sources">
    {links.map(([url, label]) => <li key={url}>
      <a href={url} target="_blank" rel="noreferrer">
        <span>{label}</span><ArrowUpRight size={12} aria-hidden="true" />
      </a>
    </li>)}
  </ul>;
}

export function ActualTruth({ post, entry, onOpen }: { post: Post; entry?: ReviewEntry; onOpen?: () => void }) {
  const title = useId();
  const fact = entry?.result?.fact_check;
  const evidence = fact ? factBrief(fact, entry?.result) : undefined;
  const rhetoric = fact ? rhetoricBrief(post, fact) : undefined;
  const conclusions = onOpen ? evidence?.shown.slice(0, 1) : evidence?.shown;
  const cited = new Set(conclusions?.flatMap(item => item.links.map(([url]) => url)));
  const rhetoricSources = fact && rhetoric ? sourceLinks(rhetoric.finding.source_urls, fact.sources).filter(([url]) => !cited.has(url)) : [];
  const hasConclusions = !!conclusions?.length;
  const noClaim = fact?.fact_check_status === 'no_verifiable_claim' || fact?.verdict === 'no_verifiable_claim';
  if (onOpen && noClaim && fact?.claims.length === 0 && !rhetoric) return null;
  const unavailable = entry?.status === 'error' || entry?.status === 'done';
  const empty = !fact ? unavailable ? 'A saved evidence report is unavailable.' : 'The evidence report is still being reviewed.'
    : noClaim ? 'The saved review identified no checkable factual claim.'
    : 'The saved evidence did not establish a factual conclusion.';
  return <section className="actual-truth" aria-labelledby={title} data-testid="actual-truth">
    <header className="actual-truth-header">
      <h3 id={title}>The Actual Truth</h3>
      {fact && onOpen && (hasConclusions || rhetoric || !noClaim) && <button type="button" className="text-button actual-truth-open" aria-haspopup="dialog" onClick={modalTrigger(onOpen)}>
        Full review &amp; sources<ChevronRight size={14} />
      </button>}
    </header>
    <div className={`actual-truth-body${rhetoric ? ' has-rhetoric' : ''}`}>
      {hasConclusions ? <div className="actual-truth-section">
        <ul className="actual-truth-facts" aria-label="Sourced findings">{conclusions.map(({index, verdict, report, links, score}) => <li key={index}>
          <p><strong style={{color: factualityColor(verdict, score, 30, 'darkInk')}}>{claimLabels[verdict]}</strong> {report}</p>
          <Citations links={links} />
        </li>)}</ul>
        {evidence && evidence.unresolved > 0 && <p className="actual-truth-gap">{evidence.unresolved} {evidence.unresolved === 1 ? 'claim still lacks' : 'claims still lack'} a sourced conclusion.</p>}
      </div> : <p className="actual-truth-gap">{empty}</p>}
      {rhetoric && <div className="actual-truth-section actual-truth-rhetoric">
        <h4>Framing{rhetoric.finding.evidence_from === 'image' && <span className="actual-truth-image"> in the attachment</span>}</h4>
        <p>{!onOpen && <strong>{categoryName(rhetoric.finding.category)} </strong>}{rhetoric.report}</p>
        {!onOpen && rhetoric.quote && <p className="actual-truth-quote"><q>{rhetoric.quote}</q></p>}
        {rhetoricSources.length > 0 && <Citations links={rhetoricSources} />}
      </div>}
    </div>
  </section>;
}
