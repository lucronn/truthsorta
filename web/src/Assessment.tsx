import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertCircle, ArrowUpRight, BookOpen, Check, ChevronRight, Clock3, ExternalLink, Info, LoaderCircle, RefreshCw, ShieldCheck, X } from 'lucide-react';
import { reviews, safeUrl } from './api';
import { useModal } from './useModal';
import { claimQuote } from './claimQuote';
import { ChristianAlignment } from './ChristianAlignment';
import { researchedVerdict, researchNote } from './claimResearch';
import type { FactualityFactors, Harm, Post, ReviewEntry, Verdict } from './types';

export const verdicts: Record<Verdict, string> = { supported: 'Supported', disputed: 'Disputed', mixed: 'Mixed evidence', unverifiable: 'Not verified', opinion: 'Opinion', satire: 'Satire' };
export const levels = { none: 'Minimal harm', low: 'Low harm', medium: 'Moderate harm', high: 'High harm', critical: 'Critical harm' };
const fullDate = (value: string) => new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const unresolved = (entry?: ReviewEntry) => entry?.result?.harm_composition?.evidence_status === 'gaps' && entry.result.harm?.score === 0;

function ClaimPassage({ claim, item, onShowOriginal }: { claim: string; item: Post; onShowOriginal: () => void }) {
  const quote = claimQuote(claim, item.content_text, item.media_attachments.some(m => m.type === 'image'));
  if (quote.scope === 'image') return <div className="claim-original"><div className="quote-attribution">Image claim · reviewer interpretation</div><h4>{claim}</h4><p className="quote-scope">This saved interpretation is not a verified verbatim transcript of the image.</p></div>;
  if (quote.scope === 'unmatched') return <div className="claim-original unmatched-claim"><div className="quote-attribution">Reviewed assertion · paraphrase</div><h4>{claim}</h4><p className="quote-scope">Exact passage not located in the saved text{item.media_attachments.some(m => m.type === 'image') ? '; this may refer to an attached image' : ''}.</p><button className="text-button" onClick={onShowOriginal}>Read original text</button></div>;
  const passage = <blockquote className="claim-quote"><strong>CLAIM: </strong><span>{quote.text}</span></blockquote>;
  return <div className="claim-original"><div className="quote-attribution">Original wording · @{item.account.acct || item.account.username || 'unknown'}</div>
    {quote.text.length > 650 ? <details className="long-claim"><summary>CLAIM: Read the original wording ({quote.text.length.toLocaleString()} characters)</summary>{passage}</details> : passage}
    {quote.context && <details className="claim-context explanation-panel"><summary>Preceding context</summary><blockquote>{quote.context}</blockquote></details>}
    {quote.text.trim() !== claim.trim() && <p className="reviewed-assertion"><strong>Reviewed assertion:</strong> {claim}</p>}
  </div>;
}

function ClaimTally({ entry }: { entry?: ReviewEntry }) {
  const claims = entry?.result?.fact_check?.claims || [];
  const labels: [Verdict, string][] = [['disputed', 'disputed'], ['mixed', 'mixed'], ['unverifiable', 'not verified'], ['supported', 'supported'], ['opinion', 'opinion'], ['satire', 'satire']];
  return <div className="claim-tally" aria-label="Claim verdict summary">{labels.map(([verdict, label]) => { const count = claims.filter(c => c.verdict === verdict).length; return count > 0 && <span className={`verdict-${verdict}`} key={verdict}><b>{count}</b> {label}</span>; })}</div>;
}

export function Meter({ harm, large = false }: { harm?: Harm | null; large?: boolean }) {
  return <div className={`meter ${large ? 'meter-large' : ''} level-${harm?.level || 'pending'}`} aria-hidden="true">
    {Array.from({ length: 20 }, (_, i) => <i key={i} className={harm && i < Math.max(1, Math.ceil(harm.score / 5)) ? 'lit' : ''} />)}
  </div>;
}

export function FactBadge({ entry }: { entry?: ReviewEntry }) {
  const fact = entry?.result?.fact_check;
  if (fact) return <span className={`fact-badge verdict-${fact.verdict}`}><BookOpen size={12} />{fact.fact_check_status === 'no_verifiable_claim' ? 'No factual claim' : verdicts[fact.verdict]}</span>;
  if (entry?.result?.error_code?.startsWith('review_openai_') || ['review_quota_exhausted', 'review_rate_limited'].includes(entry?.result?.error_code || '')) return <span className="fact-badge verdict-unverifiable"><Clock3 size={12} />Review delayed</span>;
  if (entry?.status === 'error') return <span className="fact-badge verdict-unverifiable"><AlertCircle size={12} />Check unavailable</span>;
  if (entry?.phase === 'openai_wait') return <span className="fact-badge verdict-unverifiable"><Clock3 size={12} />OpenAI retry scheduled</span>;
  if (entry?.phase === 'rate_wait' || entry?.phase === 'quota_wait') return <span className="fact-badge verdict-unverifiable"><Clock3 size={12} />Waiting to retry</span>;
  const phase = entry?.phase === 'retrying' ? 'Retry scheduled' : entry?.phase === 'reconnecting' ? 'Reconnecting' : entry?.phase === 'planning' ? 'Reading claims' : entry?.phase === 'images' ? 'Reading images' : entry?.phase === 'reviewing' ? 'Assessing evidence' : entry?.phase === 'sources' ? 'Checking sources' : 'Review queued';
  return <span className="fact-badge pending"><LoaderCircle size={12} className={entry?.status === 'checking' ? 'spin' : ''} />{entry?.status === 'checking' ? phase : 'Review queued'}</span>;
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
  if (composition?.status !== 'complete') return <p className="provisional-note"><Info size={14} />This score covers content only because the fact check is {entry?.status === 'error' ? 'unavailable' : 'pending'}.</p>;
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
    {composition.evidence_status === 'gaps' && <p className="evidence-gap"><Info size={14} /><span><strong>Evidence gap{unresolved(entry) ? ' · Risk unresolved' : ''}.</strong> {composition.evidence_note}</span></p>}
    {!compact && <>
      {influence && <p className="speaker-context"><strong>Speaker context:</strong> {composition.speaker!.potential_reach} {composition.speaker!.basis} {safeUrl(composition.speaker!.role_source) && <a className="inline-source" href={safeUrl(composition.speaker!.role_source)} target="_blank" rel="noreferrer">Role reference<ExternalLink size={12} /></a>}</p>}
      {!!composition.contributions?.length && <details className="claim-calculation"><summary>How the claims contribute ({composition.contributions.length})</summary><ol>{composition.contributions.map(c => <li key={c.claim_index}>
        Claim {c.claim_index + 1} · {c.verdict} · {c.base_points} × {c.weight} = {Number(c.weighted_points.toFixed(2))} points
        {c.factors && <div className="claim-factors">{claimFactors(c.factors)}</div>}
      </li>)}</ol><p>Distinct exact-text claims only; the total rounds once. Similar claims may still overlap. These are policy weights, not calibrated probabilities.</p></details>}
      {composition.graded_at && <p className="regraded-date">Regraded {fullDate(composition.graded_at)} · {composition.policy_version}<br />Original source-check date retained below.</p>}
    </>}
  </div>;
}

function HoverPreview({ rect, harm, entry }: { rect: DOMRect; harm?: Harm | null; entry?: ReviewEntry }) {
  const fact = entry?.result?.fact_check;
  const ref = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(12);
  useLayoutEffect(() => {
    const height = ref.current?.getBoundingClientRect().height || 0;
    const preferred = rect.top >= height + 24 ? rect.top - height - 12 : rect.bottom + 12;
    setTop(Math.max(12, Math.min(preferred, window.innerHeight - height - 12)));
  }, [rect, entry]);
  return createPortal(<div ref={ref} className="hover-preview" role="tooltip" style={{ left: Math.min(window.innerWidth - 338, Math.max(12, rect.left)), top }}>
    <div className="preview-top"><ShieldCheck size={18} /><strong>{unresolved(entry) ? 'Content only · facts unresolved' : harm ? levels[harm.level] : 'Assessment in progress'}</strong><b>{harm ? `${harm.score}/100` : '—'}</b></div>
    {fact ? <><FactBadge entry={entry} /><p className="preview-summary">{fact.summary}</p></> : <p>{harm ? 'Content score only; the fact check is incomplete.' : 'A score appears when the review is complete.'}</p>}
    {entry?.result?.harm_composition?.evidence_status === 'gaps' && <p className="preview-uncertainty">Evidence gaps · not verified doesn’t mean false.</p>}
    <div className="preview-foot">Open the review and its sources <ChevronRight size={14} /></div>
  </div>, document.body);
}

export function emptyMediaReview(item: Post, entry?: ReviewEntry) {
  const review = entry?.result;
  return !item.content_text.trim() && !!item.media_attachments?.length &&
    review?.harm?.score === 0 && !!review.fact_check && !review.fact_check.claims.length &&
    !review.fact_check.content_harm?.findings.some(finding => finding.status === 'identified' || finding.status === 'possible') &&
    !review.christlike?.signals.length;
}

export function Assessment({ item, entry, onOpen, compact = false, summarizeEmptyMedia = false }: {
  item: Post; entry?: ReviewEntry; onOpen: () => void; compact?: boolean; summarizeEmptyMedia?: boolean;
}) {
  const [hover, setHover] = useState<DOMRect | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const harm = entry?.result?.harm || ((item.media_attachments || []).some(m => m.type === 'image') ? null : item.harm);
  const combined = entry?.result?.harm_composition?.status === 'complete';
  useEffect(() => { const clear = () => setHover(null); window.addEventListener('scroll', clear, true); return () => { window.removeEventListener('scroll', clear, true); if (timer.current) clearTimeout(timer.current); }; }, []);
  function hide() { if (timer.current) clearTimeout(timer.current); setHover(null); }
  if (summarizeEmptyMedia && emptyMediaReview(item, entry)) {
    return <button className="media-review-badge" data-testid="harm-meter" onClick={onOpen}><ShieldCheck size={15} /><span>No claims in saved review</span><strong>0/100</strong><ChevronRight size={14} /></button>;
  }
  const fact = entry?.result?.fact_check;
  const claims = fact?.claims || [];
  const showTally = summarizeEmptyMedia && (claims.length > 1 || (claims.length === 1 && claims[0].verdict !== fact?.verdict));
  return <div className="assessment-stack"><div className={`assessment ${compact ? 'compact' : ''}${showTally ? ' assessment-with-claims' : ''}`}>
    <button className="assessment-trigger" data-testid="harm-meter" aria-label={`${unresolved(entry) ? `Content harm, ${harm?.score} out of 100; factual risk unresolved` : harm ? `${combined ? 'Combined harm' : 'Content score only'}, ${levels[harm.level]}, ${harm.score} out of 100` : 'Harm review pending'}. View score and fact check`}
      onPointerEnter={event => { if (event.pointerType !== 'mouse') return; const rect = event.currentTarget.getBoundingClientRect(); timer.current = setTimeout(() => setHover(rect), 250); }}
      onPointerLeave={hide} onBlur={hide} onClick={() => { hide(); onOpen(); }}>
      <span className="harm-title"><ShieldCheck size={14} /><span>{unresolved(entry) ? 'Content only' : harm ? combined ? levels[harm.level] : 'Content only' : entry?.status === 'error' ? 'Score unavailable' : 'Assessing harm'}</span></span>
      <Meter harm={unresolved(entry) ? undefined : harm} /><span className="score-number">{harm ? harm.score : '—'}<small>/100</small></span>
      <ChevronRight size={14} className="meter-chevron" />
    </button>
    <button className="fact-trigger" onClick={onOpen} aria-label="View fact check and sources">{showTally ? <ClaimTally entry={entry} /> : <FactBadge entry={entry} />}</button>
    {hover && <HoverPreview rect={hover} harm={harm} entry={entry} />}
  </div>
    <ChristianAlignment assessment={entry?.result?.christlike} pending={!entry || entry.status === 'queued' || entry.status === 'checking'} />
  </div>;
}

export function ReviewDialog({ item, parent, entry, onClose }: { item: Post; parent?: Post; entry?: ReviewEntry; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const scoreDetails = useRef<HTMLDetailsElement>(null);
  const originalDetails = useRef<HTMLDetailsElement>(null);
  const fact = entry?.result?.fact_check;
  const images = (item.media_attachments || []).filter(m => m.type === 'image');
  const harm = entry?.result?.harm || (images.length ? null : item.harm);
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
  return createPortal(<dialog ref={ref} className="review-dialog" aria-labelledby="review-title" onCancel={onClose} onClick={e => { if (e.target === e.currentTarget) { const rect = e.currentTarget.getBoundingClientRect(); if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) onClose(); } }}>
    <div className="dialog-grip" />
    <header className="dialog-header"><div className="eyebrow"><ShieldCheck size={15} /> CASE FILE</div><button className="icon-button" onClick={onClose} aria-label="Close review"><X size={21} /></button></header>
    <div className="dialog-body">
      <h2 id="review-title">{parent ? 'The comment under examination' : 'The post under examination'}</h2>
      <p className="dialog-subtitle">The evidence, the harm, and how the rhetoric treats other people.</p>
      {fact && <section className="review-takeaway" aria-label="Review at a glance"><div className="takeaway-heading"><span>THE FINDINGS</span><FactBadge entry={entry} /></div><p>{fact.summary}</p><ClaimTally entry={entry} />{entry?.result?.harm_composition?.evidence_status === 'gaps' && <p className="takeaway-gap"><Info size={14} />Some factual risk remains unresolved. Not verified does not mean false.</p>}</section>}
      <nav className="review-jumps" aria-label="Review sections"><button onClick={() => document.getElementById('review-facts')?.scrollIntoView({ block: 'start' })}>Claims and sources <span>{fact?.claims.length || 0}</span></button><button onClick={showScoreExplanation}>Score breakdown <span>{harm?.score ?? '—'}/100</span></button></nav>
      <section id="review-harm" className={`harm-detail level-${unresolved(entry) ? 'pending' : harm?.level || 'pending'}`} aria-label="Detailed harm score">
        <div className="detail-label"><span><ShieldCheck size={17} /> {unresolved(entry) ? 'CONTENT HARM' : 'HARM SCORE'}</span><span className="detail-score">{harm?.score ?? '—'}<small> / 100</small></span></div>
        <Meter harm={unresolved(entry) ? undefined : harm} large />
        <div className="meter-scale"><span>Minimal</span><span>Critical</span></div>
        <h3>{unresolved(entry) ? 'Factual risk unresolved' : harm ? levels[harm.level] : busy ? 'Assessment in progress' : 'Score unavailable'}</h3>
        {unresolved(entry) && <p className="score-uncertainty">The score covers content only, so it does not establish that the claims are true or harmless.</p>}
        {entry?.result?.harm_composition?.status !== 'complete' && <HarmBreakdown harm={harm} entry={entry} />}
        {harm && <details ref={scoreDetails} className="score-details explanation-panel"><summary>Score calculation</summary>
          <p className="score-rationale">{entry?.result?.content_harm?.rationale || harm.rationale}</p>
          {entry?.result?.harm_composition?.status === 'complete' && <HarmBreakdown harm={harm} entry={entry} />}
          {!!harm.categories.length && <div className="category-list">{harm.categories.map(category => <span key={category}>{category.replaceAll('_', ' ')}</span>)}</div>}
        </details>}
        {harm?.engine === 'heuristic' && <p className="small-note">{fact?.provider === 'local' ? 'Routine phrase · no model or search request needed.' : 'Rule-based fallback · AI scoring was unavailable.'}</p>}
        <div className="detail-meta">{entry?.result?.harm_scope === 'text_and_images' ? 'Text + images assessed' : 'Text assessed'}{harm?.cached && <><span>·</span><Check size={12} /> Saved result</>}</div>
      </section>
      <ChristianAlignment assessment={entry?.result?.christlike} pending={busy} />
      <details ref={originalDetails} className="original-item"><summary>Read the original {parent ? 'comment' : 'post'} · @{item.account.acct || item.account.username || 'unknown'}</summary><blockquote>{item.content_text || 'Image post; see the attachment in the feed.'}</blockquote></details>
      <section id="review-facts" className="fact-detail" aria-label="Detailed fact check">
        <div className="section-label"><BookOpen size={16} /><h3>Fact check</h3><FactBadge entry={entry} /></div>
        {fact && entry?.status === 'error' && <div className="evidence-note"><AlertCircle size={15} />{entry.operation === 'regrade' ? 'The score could not be recalculated, so the previous saved review is shown.' : 'The source recheck failed, so the saved review and its original check date are shown.'}</div>}
        {fact ? <>
          <details className="fact-explanation explanation-panel"><summary>How the evidence stacks up</summary><p>{fact.explanation}</p></details>
          {fact.claims.map((claim, i) => {
            const research = fact.claim_research?.find(check => check.claim_index === i);
            return <div className="claim" key={i}>
            <div className="claim-card-heading"><span>CLAIM {i + 1} OF {fact.claims.length}</span><span className={`claim-verdict verdict-${claim.verdict}`}>{researchedVerdict(claim.verdict, research) || verdicts[claim.verdict]}</span></div>
            <ClaimPassage claim={claim.claim} item={item} onShowOriginal={showOriginal} /><details className="claim-assessment explanation-panel"><summary>Why this verdict</summary><p>{claim.explanation}</p>
              {research && <p className="small-note">{researchNote(research)}</p>}
              {entry?.result?.harm_composition?.claim_indices.includes(i) && <p className="claim-contribution"><ShieldCheck size={13} />Used in the factuality adjustment</p>}
            </details>
            {!!fact.evidence_quotes?.some(q => q.claim_index === i) && <details className="evidence-quotes"><summary>Evidence passages</summary>{fact.evidence_quotes.filter(q => q.claim_index === i).map((q, index) => <figure key={index}><blockquote>{q.quote}</blockquote>{safeUrl(q.source_url) && <figcaption><a className="inline-source" href={safeUrl(q.source_url)} target="_blank" rel="noreferrer">{fact.sources.find(s => s.url === q.source_url)?.title || new URL(q.source_url).hostname}<ExternalLink size={12} /></a></figcaption>}</figure>)}</details>}
            {claim.source_urls.map(url => { const source = fact.sources.find(s => s.url === url); return safeUrl(url) && <a key={url} className="inline-source" href={safeUrl(url)} target="_blank" rel="noreferrer">{source?.title || new URL(url).hostname}<ArrowUpRight size={13} /></a>; })}
          </div>; })}
          {!!fact.sources.length && <div className="sources"><h4>The record and its sources</h4>{fact.sources.map((source, i) => safeUrl(source.url) && <a key={source.url} href={safeUrl(source.url)} target="_blank" rel="noreferrer"><span className="source-number">{i + 1}</span><span><strong>{source.title}</strong><small>{new URL(source.url).hostname.replace(/^www\./, '')}</small></span><ExternalLink size={15} /></a>)}</div>}
          {!fact.sources_checked && <div className="evidence-note"><Info size={15} />{fact.verdict === 'opinion' || fact.verdict === 'satire' ? 'No factual claim requiring external verification was identified.' : 'No external evidence supports a factual conclusion for this item.'}</div>}
          <div className="checked-date"><Clock3 size={13} /> Checked {fullDate(fact.checked_at)}{fact.cached ? ' · Saved review' : ''}</div>
          {!!fact.evidence_audit?.length && <p className="small-note">Evidence passages were matched to independently retrieved source text, although their interpretation may still be incorrect.</p>}
        </> : <div className={`review-wait ${busy ? '' : 'failed'}`}>
          {busy ? <LoaderCircle className="spin" size={24} /> : <AlertCircle size={24} />}
          <strong>{busy ? entry?.phase === 'openai_wait' ? 'OpenAI retry scheduled' : ['quota_wait', 'rate_wait'].includes(entry?.phase || '') ? 'Waiting to retry' : entry?.phase === 'retrying' ? 'Retrying automatically' : entry?.phase === 'reconnecting' ? 'Reconnecting to saved progress' : entry?.status === 'queued' ? 'Your review is in the queue' : 'Review in progress' : 'Fact check unavailable'}</strong>
          <p>{busy ? entry?.phase === 'openai_wait' ? 'The queue will retry when OpenAI can accept the review.' : ['quota_wait', 'rate_wait'].includes(entry?.phase || '') ? 'The queue will retry after the provider’s cooldown.' : entry?.phase === 'retrying' ? `A temporary failure interrupted this review. The next attempt is scheduled${entry.retryAfter ? ` in about ${entry.retryAfter} seconds` : ''}. Completed work is saved.` : 'You can keep reading while the review updates automatically.' : entry?.error || 'There was not enough information to complete this check.'}</p>
        </div>}
      </section>
      {!!fact?.content_harm?.findings.length && <section className="context-findings" aria-label="Contextual harm findings"><details className="findings-details explanation-panel">
        <summary>Harm findings <span>{fact.content_harm.findings.filter(f => f.status === 'identified').length} identified · {fact.content_harm.findings.filter(f => f.status === 'possible').length} possible</span></summary>
        {fact.content_harm.findings.map((finding, i) => <article className={`finding-card finding-${finding.status}`} key={i}>
          <div className="finding-heading"><h4>{finding.category.replaceAll('_', ' ')}</h4><span>{finding.status === 'possible' ? 'Possible interpretation' : 'Identified'} · {finding.confidence} confidence</span></div>
          <div className="finding-evidence-label">{finding.evidence_from === 'image' ? 'Visible image evidence' : 'Passage in this item'}</div>
          <blockquote>{finding.excerpt}</blockquote>
          {finding.target && <p className="finding-target"><strong>Target:</strong> {finding.target}</p>}
          <p>{finding.explanation}</p>
          {finding.intent_evidence && <p><strong>Evidence of intent:</strong> {finding.intent_evidence}</p>}
          {finding.campaign_scope && <p className="evidence-note">{({mobilization_call: 'A call to mobilize harassment; participation is not established.', observed_repetition: 'Repeated text observed; coordination is not established.', documented_campaign: 'Campaign context is supported by the cited external evidence.'})[finding.campaign_scope]}</p>}
          {finding.source_urls.map(url => { const source = fact.sources.find(s => s.url === url); return safeUrl(url) && <a key={url} className="inline-source" href={safeUrl(url)} target="_blank" rel="noreferrer">{source?.title || new URL(url).hostname}<ArrowUpRight size={13} /></a>; })}
        </article>)}
      </details></section>}
      {!!fact?.content_harm?.limitations.length && <section className="review-limitations" aria-label="Review limitations"><details className="limitations-details explanation-panel"><summary>Limits of this review <span>{fact.content_harm.limitations.length}</span></summary><ul>{fact.content_harm.limitations.map((limit, i) => <li key={i}>{limit}</li>)}</ul></details></section>}
      <div className="review-disclaimer"><Info size={16} /><p>This AI-assisted review reflects the evidence available on the date shown and may contain errors. The linked sources provide context for its findings.</p></div>
    </div>
    <footer className="dialog-footer"><span>{fact?.model || 'Source-backed review'}{images.length ? ` · ${fact?.images_included ?? 0} images assessed` : ''}</span><div className="dialog-actions">{fact && <button className="secondary-button" disabled={busy} onClick={() => reviews.enqueue(item, parent, true, true)}><RefreshCw size={14} />Regrade saved score</button>}<button className="secondary-button" disabled={busy} onClick={() => reviews.enqueue(item, parent, true)}><RefreshCw size={14} />{fact ? 'Recheck sources' : 'Retry review'}</button></div></footer>
  </dialog>, document.body);
}
