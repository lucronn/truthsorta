import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { ActualTruth } from './ActualTruth';
import { ArrowUpRight, BookOpen, Clock3, ExternalLink, Info, RefreshCw, ShieldCheck, X } from 'lucide-react';
import { reviews, safeUrl } from './api';
import { dismissOnBackdrop, modalTrigger, useModal } from './useModal';
import { claimQuote, screenshotAttribution, screenshotClaimQuote } from './claimQuote';
import { ChristianAlignment } from './ChristianAlignment';
import { researchedVerdict, researchNote } from './claimResearch';
import { cleanText } from './text';
import { displayHarm, factBrief, findingPassage, groundedFindings, reviewReading } from './reviewStatus';
import './review-detail.css';
import { factualityColor, severityPalette } from './severity';
import type { FactReview, FactualityFactors, Harm, Post, Review, ReviewEntry, ReviewVerdict, Verdict } from './types';

export const verdicts: Record<ReviewVerdict, string> = { supported: 'Supported', disputed: 'Disputed', mixed: 'Mixed evidence', unverifiable: 'Not verified', opinion: 'Opinion', satire: 'Satire', no_verifiable_claim: 'No checkable claim identified' };
export const levels = { none: 'Minimal harm', low: 'Low harm', medium: 'Moderate harm', high: 'High harm', critical: 'Critical harm' };
const fullDate = (value: string) => new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const unresolved = (entry?: ReviewEntry) => entry?.result?.harm_composition?.evidence_status === 'gaps' && entry.result.harm?.score === 0;

function ClaimPassage({ claim, item, fact, onShowOriginal }: {
  claim: string; item: Post; fact: FactReview; onShowOriginal: () => void;
}) {
  const original = cleanText(item.content_text);
  let caption = claimQuote(claim, original, item.media_attachments.some(m => m.type === 'image'));
  if (caption.scope === 'unmatched') {
    const match = findingPassage(original, claim) ?? findingPassage(original, claim.replace(/[.!?]$/, ''));
    if (match?.quote && !match.contextual) caption = {scope: 'passage', text: match.quote};
  }
  const image = caption.scope === 'passage' ? undefined : screenshotClaimQuote(claim, fact.screenshot_transcripts || []);
  const quote = image?.quote || caption;
  if (quote.scope === 'image') return <div className="claim-original"><div className="quote-attribution">Image claim · reviewer interpretation</div><h4>{claim}</h4></div>;
  if (quote.scope === 'unmatched') return <div className="claim-original unmatched-claim"><div className="quote-attribution">Reviewed assertion · paraphrase</div><h4>{claim}</h4>{item.media_attachments.some(m => m.type === 'image') && <p className="quote-scope">May refer to an attached image.</p>}{cleanText(item.content_text).trim() && <button className="text-button" onClick={onShowOriginal}>Read original text</button>}</div>;
  const passage = <blockquote className="claim-quote"><strong>CLAIM: </strong><span>{quote.text}</span></blockquote>;
  return <div className="claim-original"><div className="quote-attribution">{image ? screenshotAttribution(image.transcript) : `Original wording · @${item.account.acct || item.account.username || 'unknown'}`}</div>
    {quote.text.length > 650 ? <details className="long-claim"><summary>CLAIM: Read the original wording ({quote.text.length.toLocaleString()} characters)</summary>{passage}</details> : passage}
    {quote.context && <details className="claim-context explanation-panel"><summary>Preceding context</summary><blockquote>{quote.context}</blockquote></details>}
    {quote.text.trim() !== claim.trim() && <p className="reviewed-assertion"><strong>Reviewed assertion:</strong> {claim}</p>}
  </div>;
}

function ClaimTally({ entry, tone = 'lightInk' }: { entry?: ReviewEntry; tone?: 'lightInk' | 'darkInk' }) {
  const claims = entry?.result?.fact_check?.claims || [];
  const labels: [Verdict, string][] = [['disputed', 'disputed'], ['mixed', 'mixed'], ['unverifiable', 'not verified'], ['supported', 'supported'], ['opinion', 'opinion'], ['satire', 'satire']];
  const contributions = entry?.result?.harm_composition?.contributions || [];
  return <span className="claim-tally" role="group" aria-label="Claim verdict summary">{labels.map(([verdict, label]) => {
    const count = claims.filter(claim => claim.verdict === verdict).length;
    const highest = Math.max(-1, ...contributions.filter(claim => claim.verdict === verdict).map(claim => claim.base_points));
    return count > 0 && <span className={`verdict-${verdict}`} key={verdict} style={{color: factualityColor(verdict, highest < 0 ? undefined : highest, 30, tone)}}><b>{count}</b> {label}</span>;
  })}</span>;
}

export function Meter({ harm, large = false }: { harm?: Harm | null; large?: boolean }) {
  const style = harm ? {'--meter-color': `rgb(${severityPalette[harm.level].rgb})`} as CSSProperties : undefined;
  return <div className={`meter ${large ? 'meter-large' : ''} level-${harm?.level || 'pending'}`} style={style} aria-hidden="true">
    {Array.from({ length: 20 }, (_, i) => <i key={i} className={harm && i < Math.ceil(harm.score / 5) ? 'lit' : ''} />)}
  </div>;
}

export function FactBadge({ entry, tone = 'lightInk' }: { entry?: ReviewEntry; tone?: 'lightInk' | 'darkInk' }) {
  const fact = entry?.result?.fact_check;
  const composition = entry?.result?.harm_composition;
  if (fact) return <span className={`fact-badge verdict-${fact.verdict}`}
    style={{color: factualityColor(fact.verdict, composition?.status === 'complete' ? composition.factuality_risk : undefined, 60, tone)}}><BookOpen aria-hidden="true" size={12} />{fact.fact_check_status === 'no_verifiable_claim' && fact.verdict !== 'no_verifiable_claim' ? 'No factual claim' : verdicts[fact.verdict]}</span>;
  return null;
}

function claimFactors(factors: FactualityFactors): string {
  const parts = [`Verdict ${factors.verdict_points}`];
  if (factors.stakes_points) parts.push(`Public stakes +${factors.stakes_points}`);
  if (factors.evidence_points) parts.push(`Matched passages +${factors.evidence_points}`);
  if (factors.linked_harm_points) parts.push(`Linked harm +${factors.linked_harm_points}`);
  if (factors.materiality === 'incidental') parts.push('Minor error capped at 5');
  else if (factors.verdict_points + factors.stakes_points + factors.evidence_points + factors.linked_harm_points > 30) {
    parts.push('Claim capped at 30');
  }
  return parts.join(' · ');
}

function HarmBreakdown({ harm, entry, compact = false }: { harm?: Harm | null; entry?: ReviewEntry; compact?: boolean }) {
  if (!harm) return null;
  const composition = entry?.result?.harm_composition;
  if (composition?.status !== 'complete') return <p className="provisional-note"><Info aria-hidden="true" size={14} />This score covers content only because the fact check is {entry?.status === 'error' ? 'unavailable' : 'pending'}.</p>;
  const authority = composition.authority_adjustment || 0;
  const influence = composition.speaker?.role === 'us_president';
  return <div className={`harm-breakdown ${compact ? 'breakdown-compact' : ''}`} data-testid="harm-breakdown">
    <div className={`score-formula ${influence ? 'with-authority' : ''}`} aria-label={`Content ${composition.content_score}, plus factuality ${composition.factuality_adjustment}${influence ? `, plus authority ${authority}` : ''}, equals combined harm ${composition.combined_score}`}>
      <span><b>{composition.content_score}</b><small>Content</small></span><em>+</em>
      <span><b>{composition.factuality_adjustment}</b><small>Factuality</small></span><em>{influence ? '+' : '='}</em>
      {influence && <><span><b>{authority}</b><small>Authority</small></span><em>=</em></>}
      <span className="formula-total"><b>{composition.combined_score}</b><small>{unresolved(entry) ? 'Identified' : 'Combined'}</small></span>
    </div>
    <p>{composition.explanation}</p>
    {composition.evidence_status === 'gaps' && <p className="evidence-gap"><Info aria-hidden="true" size={14} /><span><strong>Evidence gap{unresolved(entry) ? ' · Risk unresolved' : ''}.</strong> {composition.evidence_note}</span></p>}
    {!compact && <>
      {influence && <p className="speaker-context"><strong>Speaker context:</strong> {composition.speaker!.potential_reach} {composition.speaker!.basis} {safeUrl(composition.speaker!.role_source) && <a className="inline-source" href={safeUrl(composition.speaker!.role_source)} target="_blank" rel="noreferrer">Role reference<ExternalLink aria-hidden="true" size={12} /></a>}</p>}
      {!!composition.contributions?.length && <details className="claim-calculation"><summary>How the claims contribute ({composition.contributions.length})</summary><ol>{composition.contributions.map(c => <li key={c.claim_index}>
        Claim {c.claim_index + 1} · {c.verdict} · {c.base_points} × {c.weight} = {Number(c.weighted_points.toFixed(2))} points
        {c.factors && <div className="claim-factors">{claimFactors(c.factors)}</div>}
      </li>)}</ol><p>Distinct exact-text claims only; the total rounds once. Similar claims may still overlap. These are policy weights, not calibrated probabilities.</p></details>}
      {composition.graded_at && <p className="regraded-date">Regraded {fullDate(composition.graded_at)} · {composition.policy_version}<br />Original source-check date retained below.</p>}
    </>}
  </div>;
}

function HoverPreview({ id, rect, harm, limited, entry, report, onEnter, onLeave }: {
  id: string; rect: DOMRect; harm?: Harm | null; limited: boolean; entry?: ReviewEntry; report?: string; onEnter: () => void; onLeave: () => void;
}) {
  const fact = entry?.result?.fact_check;
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ left: 12, top: 12 });
  useLayoutEffect(() => {
    const { width, height } = ref.current!.getBoundingClientRect();
    const preferred = rect.top >= height + 12 ? rect.top - height : rect.bottom;
    setPosition({
      left: Math.max(12, Math.min(rect.left, window.innerWidth - width - 12)),
      top: Math.max(12, Math.min(preferred, window.innerHeight - height - 12)),
    });
  }, [rect, entry]);
  return createPortal(<div ref={ref} id={id} className="hover-preview" role="tooltip" style={position}
    onPointerEnter={onEnter} onPointerLeave={onLeave}>
    <div className="preview-top"><ShieldCheck aria-hidden="true" size={18} /><strong>{harm ? levels[harm.level] + (limited ? ' · partial review' : '') : 'Assessment limits'}</strong>{harm && <b>{harm.score}/100</b>}</div>
    {fact?.claims.length ? <FactBadge entry={entry} /> : null}
    {report && <p className="preview-summary">{report}</p>}
  </div>, document.body);
}

export function emptyMediaReview(item: Post, entry?: ReviewEntry) {
  const review = entry?.result;
  return !item.content_text.trim() && !!item.media_attachments?.length &&
    review?.harm?.score === 0 && !!review.fact_check && !review.fact_check.claims.length &&
    !review.fact_check.content_harm?.findings.some(finding => finding.status === 'identified' || finding.status === 'possible') &&
    !review.christlike?.signals.length;
}

export function CardScore({ item, review, onOpen, caption }: {
  item?: Post; review?: Review | null; onOpen: () => void; caption?: string;
}) {
  const entry = useMemo<ReviewEntry | undefined>(() => review ? {status: 'done', result: review} : undefined, [review]);
  const [hover, setHover] = useState<DOMRect | null>(null);
  const tooltipId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const reading = item ? reviewReading(item, review) : undefined;
  const limited = reading ? reading.scoreState !== 'assessed' : unresolved(entry);
  const harm = reading ? displayHarm(review, reading) : review?.harm;
  const combined = review?.harm_composition?.status === 'complete';
  const contentOnly = unresolved(entry);
  const label = !harm ? 'Assessment limits' : limited ? 'Harm · partial review' : caption || (contentOnly || !combined ? 'Content harm' : 'Combined harm');
  const scoreDescription = harm ? `${label}, ${levels[harm.level]}, ${harm.score} out of 100` : 'Assessment limits';
  const hide = useCallback(() => { clearTimeout(timer.current); setHover(null); }, []);
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (!hover) return;
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') hide(); };
    const scroll = (event: Event) => {
      if (!(event.target instanceof Node) || !document.getElementById(tooltipId)?.contains(event.target)) hide();
    };
    window.addEventListener('keydown', escape);
    window.addEventListener('scroll', scroll, true);
    window.addEventListener('resize', hide);
    return () => {
      window.removeEventListener('keydown', escape);
      window.removeEventListener('scroll', scroll, true);
      window.removeEventListener('resize', hide);
    };
  }, [hover, hide, tooltipId]);
  function preview() {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      if (trigger.current && !document.querySelector('dialog[open]')) setHover(trigger.current.getBoundingClientRect());
    }, 250);
  }
  function leave() {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      if (!trigger.current?.matches(':hover, :focus-visible') && !document.getElementById(tooltipId)?.matches(':hover')) hide();
    }, 180);
  }
  return <>
    <button ref={trigger} type="button" className={`rank-score rank-level-${harm?.level || 'pending'}`} data-testid="harm-meter"
      style={{color: harm ? severityPalette[harm.level].darkInk : undefined}}
      aria-haspopup="dialog" aria-describedby={hover ? tooltipId : undefined}
      aria-label={`${scoreDescription}. View score and fact check`}
      onPointerEnter={event => { if (event.pointerType === 'mouse') preview(); }} onPointerLeave={leave}
      onFocus={event => { if (event.currentTarget.matches(':focus-visible')) preview(); }} onBlur={leave}
      onClick={modalTrigger(() => { hide(); onOpen(); })}>
      {harm && <span className="rank-score-value"><strong>{harm.score}</strong><small>/100</small></span>}
      <span>{label}</span>
    </button>
    {hover && <HoverPreview id={tooltipId} rect={hover} harm={harm} limited={limited} entry={entry} report={reading?.note?.text || (review?.fact_check ? factBrief(review.fact_check, review).shown[0]?.report : undefined)} onEnter={() => clearTimeout(timer.current)} onLeave={leave} />}
  </>;
}

export function CardFacts({ entry, onOpen }: { entry?: ReviewEntry; onOpen?: () => void }) {
  const fact = entry?.result?.fact_check;
  if (!fact) return null;
  const tally = fact.claims.length > 1 || (fact.claims.length === 1 && fact.claims[0].verdict !== fact.verdict);
  const badge = tally ? <ClaimTally entry={entry} tone="darkInk" /> : <FactBadge entry={entry} tone="darkInk" />;
  if (!onOpen) return <span className="card-fact-trigger">{badge}</span>;
  return <button type="button" className="fact-trigger card-fact-trigger" aria-haspopup="dialog" onClick={modalTrigger(onOpen)}
    aria-label={`View fact check and sources: ${verdicts[fact.verdict]}`}>
    {badge}
  </button>;
}

export function ReviewDialog({ item, parent, entry, onClose }: { item: Post; parent?: Post; entry?: ReviewEntry; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const scoreDetails = useRef<HTMLDetailsElement>(null);
  const originalDetails = useRef<HTMLDetailsElement>(null);
  const fact = entry?.result?.fact_check;
  const images = (item.media_attachments || []).filter(m => m.type === 'image');
  const review = entry?.result;
  const reading = reviewReading(item, review);
  const {note, scoreState} = reading;
  const harm = review?.harm;
  const scored = !!displayHarm(review, reading);
  const attributed = new Set(groundedFindings(item, review));
  const claimCount = fact?.claims.length ?? 0;
  const commentFinding = parent && fact ? factBrief(fact, review).shown[0] : undefined;
  const commentLead = note?.text || commentFinding?.report;
  const hasFacts = !!fact && (claimCount > 0 || fact.sources.some(source => safeUrl(source.url)));
  const account = item.account.acct || item.account.username;
  const originalText = cleanText(item.content_text);
  const busy = !entry || entry.status === 'queued' || entry.status === 'checking';
  function showScoreExplanation() {
    if (scoreDetails.current) {
      scoreDetails.current.open = true;
      scoreDetails.current.querySelector('summary')?.focus({ preventScroll: true });
    }
    document.getElementById('review-harm')?.scrollIntoView({ block: 'start' });
  }
  function showOriginal() {
    if (originalDetails.current) {
      originalDetails.current.open = true;
      originalDetails.current.querySelector('summary')?.focus({ preventScroll: true });
      originalDetails.current.scrollIntoView({ block: 'start' });
    }
  }
  useModal(ref);
  return createPortal(<dialog ref={ref} className="review-dialog" aria-labelledby="review-title" onCancel={onClose} onClick={dismissOnBackdrop(onClose)}>
    <div className="dialog-grip" />
    <header className="dialog-header"><h2 id="review-title">{parent ? 'Comment review' : 'Post review'} · @{item.account.acct || item.account.username || 'unknown'}</h2><button className="icon-button" onClick={onClose} aria-label="Close review"><X aria-hidden="true" size={21} /></button></header>
    <div className="dialog-body">
      {!parent ? <section aria-label="Review at a glance"><ActualTruth post={item} entry={entry} /></section> :
        commentLead && <section className="review-takeaway" aria-label="Review at a glance">
          <h3>{note?.label || 'Evidence'}</h3>
          <p>{commentLead}</p>
          {note?.quote && <blockquote>{note.quote}</blockquote>}
          {(note ? note.sources.map(source => [source.url, source.title]) : commentFinding?.links || []).map(([url, title]) =>
            safeUrl(url) && <a className="inline-source" key={url} href={safeUrl(url)} target="_blank" rel="noreferrer">{title}<ExternalLink aria-hidden="true" size={12} /></a>)}
        </section>}
      {hasFacts && <nav className="review-jumps" aria-label="Review sections"><button onClick={() => {
        const section = document.getElementById('review-facts');
        section?.focus({ preventScroll: true });
        section?.scrollIntoView({ block: 'start' });
      }}>Claims and sources <span>{claimCount}</span></button>{harm && <button onClick={showScoreExplanation}>Score breakdown</button>}</nav>}
      {harm && <section id="review-harm" className={`harm-detail level-${scored ? harm.level : 'pending'}`} aria-label="Detailed harm score">
        <div className="detail-label"><h3><ShieldCheck aria-hidden="true" size={17} /> {scored ? levels[harm.level] + (scoreState === 'limited' ? ' · partial review' : '') : 'Assessment limits'}</h3>{scored && <span className="detail-score">{harm.score}<small> / 100</small></span>}</div>
        {scored && <Meter harm={harm} large />}
        {!scored && note?.kind !== 'limitation' && <p className="score-uncertainty">{review?.harm_composition?.evidence_note || 'The saved review covers only part of this item.'}</p>}
        <details ref={scoreDetails} className="score-details explanation-panel"><summary>{scored ? 'Score calculation' : 'What was assessed'}</summary>
          <p className="score-rationale">{scored ? review?.content_harm?.rationale || harm.rationale : note?.text || review?.harm_composition?.evidence_note}</p>
          {(scored || unresolved(entry)) && <HarmBreakdown harm={harm} entry={entry} />}
          {scored && !!harm.categories.length && <div className="category-list">{harm.categories.map(category => <span key={category}>{category.replaceAll('_', ' ')}</span>)}</div>}
        </details>
      </section>}
      <ChristianAlignment assessment={entry?.result?.christlike} contentLevel={entry?.result?.content_harm?.level ?? fact?.content_harm.level} />
      {!!originalText && <details ref={originalDetails} className="original-item"><summary>Read the original {parent ? 'comment' : 'post'}{account && ` · @${account}`}</summary><blockquote>{originalText}</blockquote></details>}
      {hasFacts && <section id="review-facts" className="fact-detail" aria-label="Detailed fact check" tabIndex={-1}>
        <div className="section-label"><BookOpen aria-hidden="true" size={16} /><h3>Fact check</h3>{claimCount > 1 ? <ClaimTally entry={entry} /> : <FactBadge entry={entry} />}</div>
        <p className="checked-date"><Clock3 aria-hidden="true" size={13} /> Checked {fullDate(fact.checked_at)}</p>
          {fact.claims.map((claim, i) => {
            const research = fact.claim_research?.find(check => check.claim_index === i && check.status !== 'incomplete');
            const points = entry?.result?.harm_composition?.contributions?.find(contribution => contribution.claim_index === i)?.base_points;
            return <div className="claim" key={i}>
            <div className="claim-card-heading"><span>CLAIM {i + 1} OF {fact.claims.length}</span><span className={`claim-verdict verdict-${claim.verdict}`} style={{color: factualityColor(claim.verdict, points)}}>{researchedVerdict(claim.verdict, research) || verdicts[claim.verdict]}</span></div>
            <ClaimPassage claim={claim.claim} item={item} fact={fact} onShowOriginal={showOriginal} /><details className="claim-assessment explanation-panel"><summary>Why this verdict</summary><p>{claim.explanation}</p>
              {research && <p className="small-note">{researchNote(research)}</p>}
              {entry?.result?.harm_composition?.claim_indices.includes(i) && <p className="claim-contribution"><ShieldCheck aria-hidden="true" size={13} />Used in the factuality adjustment</p>}
            </details>
            {!!fact.evidence_quotes?.some(q => q.claim_index === i) && <details className="evidence-quotes"><summary>Evidence passages</summary>{fact.evidence_quotes.filter(q => q.claim_index === i).map((q, index) => <figure key={index}><blockquote>{q.quote}</blockquote>{safeUrl(q.source_url) && <figcaption><a className="inline-source" href={safeUrl(q.source_url)} target="_blank" rel="noreferrer">{fact.sources.find(s => s.url === q.source_url)?.title || new URL(q.source_url).hostname}<ExternalLink aria-hidden="true" size={12} /></a></figcaption>}</figure>)}</details>}
            {claim.source_urls.map(url => { const source = fact.sources.find(s => s.url === url); return safeUrl(url) && <a key={url} className="inline-source" href={safeUrl(url)} target="_blank" rel="noreferrer">{source?.title || new URL(url).hostname}<ArrowUpRight aria-hidden="true" size={13} /></a>; })}
          </div>; })}
          {fact.sources.some(source => safeUrl(source.url)) && <details className="sources explanation-panel"><summary>All sources ({fact.sources.filter(source => safeUrl(source.url)).length})</summary>{fact.sources.map((source, i) => safeUrl(source.url) && <a key={source.url} href={safeUrl(source.url)} target="_blank" rel="noreferrer"><span className="source-number">{i + 1}</span><span><strong>{source.title}</strong><small>{new URL(source.url).hostname.replace(/^www\./, '')}</small></span><ExternalLink aria-hidden="true" size={15} /></a>)}</details>}
      </section>}
      {!!fact?.content_harm?.findings.length && <section className="context-findings" aria-label="Contextual harm findings"><details className="findings-details explanation-panel">
        <summary>Harm findings <span>{fact.content_harm.findings.length}</span></summary>
        {fact.content_harm.findings.map((finding, i) => {
          const verified = attributed.has(finding);
          const unconfirmed = !verified && finding.status === 'identified';
          const status = unconfirmed ? 'Attribution unconfirmed' : verified ? 'Identified' : 'Possible interpretation';
          return <article className={`finding-card finding-${verified ? 'identified' : 'possible'}`} key={i}>
          <div className="finding-heading"><h4>{finding.category.replaceAll('_', ' ')}</h4><span>{status}{!unconfirmed && ` · ${finding.confidence} confidence`}</span></div>
          <div className="finding-evidence-label">{unconfirmed ? 'Excerpt recorded by the reviewer' : finding.evidence_from === 'image' ? 'Visible image evidence' : 'Passage in this item'}</div>
          <blockquote>{cleanText(finding.excerpt)}</blockquote>
          {verified && finding.target && <p className="finding-target"><strong>Target:</strong> {finding.target}</p>}
          <p>{unconfirmed ? 'The saved evidence does not establish that this reading applies to the author’s own words.' : finding.explanation}</p>
          {verified && finding.intent_evidence && <p><strong>Evidence of intent:</strong> {finding.intent_evidence}</p>}
          {verified && finding.campaign_scope && <p className="evidence-note">{({mobilization_call: 'The passage calls for people to take part in harassment.', observed_repetition: 'The review found repeated wording.', documented_campaign: 'The cited sources document campaign activity.'})[finding.campaign_scope]}</p>}
          {finding.source_urls.map(url => { const source = fact.sources.find(s => s.url === url); return safeUrl(url) && <a key={url} className="inline-source" href={safeUrl(url)} target="_blank" rel="noreferrer">{source?.title || new URL(url).hostname}<ArrowUpRight aria-hidden="true" size={13} /></a>; })}
        </article>; })}
      </details></section>}
      {!!fact?.content_harm?.limitations.length && <section className="review-limitations" aria-label="Review limitations"><details className="limitations-details explanation-panel"><summary>{fact.claim_research?.some(check => check.status === 'concluded') ? 'Limits recorded at the original check' : 'Limits of this review'} <span>{fact.content_harm.limitations.length}</span></summary><ul>{fact.content_harm.limitations.map((limit, i) => <li key={i}>{limit}</li>)}</ul></details></section>}
      <details className="review-tools explanation-panel">
        <summary>Review tools</summary>
        {fact && <p>{!hasFacts && `Checked ${fullDate(fact.checked_at)} · `}{fact.model}{images.length ? ` · ${fact.images_included} images assessed` : ''}</p>}
        <div className="dialog-actions">{fact && <button className="secondary-button" disabled={busy} onClick={() => reviews.enqueue(item, parent, true, true)}><RefreshCw aria-hidden="true" size={14} />Regrade saved score</button>}<button className="secondary-button" disabled={busy} onClick={() => reviews.enqueue(item, parent, true)}><RefreshCw aria-hidden="true" size={14} />{fact ? 'Recheck sources' : 'Retry review'}</button></div>
      </details>
    </div>

  </dialog>, document.body);
}
