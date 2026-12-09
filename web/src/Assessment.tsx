import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ActualTruth } from './ActualTruth';
import { BookOpen, Clock3, ExternalLink, Info, RefreshCw, ShieldCheck, X } from 'lucide-react';
import { reviews, safeUrl } from './api';
import { dismissOnBackdrop, modalTrigger, useModal } from './useModal';
import { claimQuote, screenshotAttribution, screenshotClaimQuote } from './claimQuote';
import { ChristianAlignment } from './ChristianAlignment';
import { claimExplanation, claimTallies, claimVerdict, factVerdict, publicExplanation, reportSentences } from './claimResearch';
import { ContextualRebuttal } from './ContextualRebuttal';
import { CallbackLink } from './Editorial';
import { TextContent } from './PostContent';
import { Engagement, RankingDetails, ReviewAttachments, ReviewTargets } from './ReviewContext';
import { SearchDetails } from './SearchDetails';
import { SecondAnalysis } from './SecondAnalysis';
import { SourceProvider, SourceRefs } from './ReviewSources';
import { numberedImages } from './reviewImages';
import { cleanText } from './text';
import { displayHarm, findingPassage, groundedFindings, factualityRating, reviewReading } from './reviewStatus';
import './review-detail.css';
import { factualityColor, harmLevelForScore, severityInk, severityLabel } from './severity';
import type { ArchiveCallback, FactReview, FactualityFactors, Harm, Post, RankingContext, Review, ReviewEntry, ReviewVerdict } from './types';
const fullDate = (value: string) => new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const unresolved = (entry?: ReviewEntry) => entry?.result?.harm_composition?.evidence_status === 'gaps' && entry.result.harm?.score === 0;
export type ReviewSection = 'overview' | 'harm' | 'facts';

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
  const number = image && item.media_attachments.filter(media => media.type === 'image').length > 1
    ? numberedImages(item)[image.transcript.image_index] : undefined;
  return <div className="claim-original"><div className="quote-attribution">{image ? screenshotAttribution(image.transcript, number) : `Original wording · @${item.account.acct || item.account.username || 'unknown'}`}</div>
    {quote.text.length > 650 ? <details className="long-claim"><summary>CLAIM: Read the original wording ({quote.text.length.toLocaleString()} characters)</summary>{passage}</details> : passage}
    {quote.context && <details className="claim-context explanation-panel"><summary>Preceding context</summary><blockquote>{quote.context}</blockquote></details>}
    {quote.text.trim() !== claim.trim() && <p className="reviewed-assertion"><strong>Reviewed assertion:</strong> {claim}</p>}
  </div>;
}

function ClaimTally({ entry }: { entry?: ReviewEntry }) {
  const fact = entry?.result?.fact_check;
  if (!fact) return null;
  const contributions = entry?.result?.harm_composition?.contributions || [];
  return <span className="claim-tally" role="group" aria-label="Claim verdict summary">{claimTallies(fact).map(({indices, label, verdict}) => {
    const highest = Math.max(-1, ...contributions.filter(claim => indices.includes(claim.claim_index)).map(claim => claim.base_points));
    return <span className={`verdict-${verdict}`} key={label} style={{color: factualityColor(verdict, highest < 0 ? undefined : highest)}}><b>{indices.length}</b> {label}</span>;
  })}</span>;
}

export function Meter({ harm, large = false }: { harm?: Harm | null; large?: boolean }) {
  const style = harm ? {color: severityInk(harm.level)} : undefined;
  return <div className={`meter ${large ? 'meter-large' : ''} level-${harm?.level || 'pending'}`} style={style} aria-hidden="true">
    {Array.from({ length: 20 }, (_, i) => <i key={i} className={harm && i < Math.ceil(harm.score / 5) ? 'lit' : ''} />)}
  </div>;
}

export function FactBadge({ entry, label, verdict, showIcon = true }: {
  entry?: ReviewEntry; label?: string; verdict?: ReviewVerdict; showIcon?: boolean;
}) {
  const fact = entry?.result?.fact_check;
  const composition = entry?.result?.harm_composition;
  if (!fact) return null;
  const singleClaim = fact.verdict !== 'no_verifiable_claim' && fact.claims.length === 1 ? fact.claims[0] : undefined;
  const colorVerdict = verdict ?? singleClaim?.verdict ?? fact.verdict;
  return <span className={`fact-badge verdict-${colorVerdict}`}
    style={{color: factualityColor(colorVerdict, composition?.status === 'complete' ? composition.factuality_risk : undefined, 60)}}>{showIcon && <BookOpen aria-hidden="true" size={12} />}{label ?? factVerdict(fact)}</span>;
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

function HarmBreakdown({ harm, entry, scored }: { harm: Harm; entry?: ReviewEntry; scored: boolean }) {
  const composition = entry?.result?.harm_composition;
  if (composition?.status !== 'complete') return <p className="provisional-note"><Info aria-hidden="true" size={14} />This score covers content harm only. {entry?.status === 'error' ? 'The source check is unavailable.' : 'Awaiting source verification.'}</p>;
  const authority = composition.authority_adjustment || 0;
  const influence = composition.speaker?.role === 'us_president';
  const content = entry?.result?.content_harm ?? entry?.result?.fact_check?.content_harm;
  const contentLevel = content?.score === composition.content_score ? content.level : harmLevelForScore(composition.content_score);
  const combinedLevel = harm.score === composition.combined_score ? harm.level : harmLevelForScore(composition.combined_score);
  const evidenceNote = publicExplanation(composition.evidence_note || '').split(/(?<=[.!?])\s+/)
    .filter(sentence => !/^(?:(?:\d+|one) claim(?:s|\(s\))? remains? unverified\.|The saved review reports incomplete coverage\.|Uncertainty is not a falsehood finding\b)/i.test(sentence)).join(' ');
  return <div className="harm-breakdown" data-testid="harm-breakdown">
    {scored && <><div className={`score-formula ${influence ? 'with-authority' : ''}`} aria-label={`Content ${composition.content_score} (${severityLabel[contentLevel]}), plus factuality ${composition.factuality_adjustment}${influence ? `, plus authority ${authority}` : ''}, equals combined harm ${composition.combined_score} (${severityLabel[combinedLevel]})`}>
      <span><b style={{color: severityInk(contentLevel)}}>{composition.content_score}<small className="formula-tier"> · {severityLabel[contentLevel]}</small></b><small>Content</small></span><em>+</em>
      <span><b>{composition.factuality_adjustment}</b><small>Factuality</small></span><em>{influence ? '+' : '='}</em>
      {influence && <><span><b>{authority}</b><small>Authority</small></span><em>=</em></>}
      <span className="formula-total"><b style={{color: severityInk(combinedLevel)}}>{composition.combined_score}<small className="formula-tier"> · {severityLabel[combinedLevel]}</small></b><small>Combined</small></span>
    </div>
    <p>{publicExplanation(composition.explanation)}</p></>}
    {composition.evidence_status === 'gaps' && <p className="evidence-gap"><Info aria-hidden="true" size={14} /><span><strong>Evidence gap{unresolved(entry) ? ' · Risk unresolved' : ''}.</strong> {evidenceNote || 'This calculation includes only risks supported by the available evidence.'}</span></p>}
      {influence && <p className="speaker-context"><strong>Speaker context:</strong> {composition.speaker!.potential_reach} {composition.speaker!.basis} {safeUrl(composition.speaker!.role_source) && <a className="inline-source" href={safeUrl(composition.speaker!.role_source)} target="_blank" rel="noreferrer">Role reference<ExternalLink aria-hidden="true" size={12} /></a>}</p>}
      {!!composition.contributions?.length && <details className="claim-calculation"><summary>How the claims contribute ({composition.contributions.length})</summary><ol>{composition.contributions.map(c => <li key={c.claim_index}>
        Claim {c.claim_index + 1} · {c.verdict} · {c.base_points} × {c.weight} = {Number(c.weighted_points.toFixed(2))} points
        {c.factors && <div className="claim-factors">{claimFactors(c.factors)}</div>}
      </li>)}</ol><p>Distinct exact-text claims only; the total rounds once. Similar claims may still overlap. These are policy weights, not calibrated probabilities.</p></details>}
      {composition.graded_at && <p className="regraded-date">Regraded {fullDate(composition.graded_at)} · {composition.policy_version}<br />Original source-check date retained below.</p>}
  </div>;
}

function HoverPreview({ id, rect, harm, limited, entry, rating, limitMessage, onEnter, onLeave }: {
  rating?: ReturnType<typeof factualityRating>; id: string; rect: DOMRect; harm?: Harm | null; limited: boolean; entry?: ReviewEntry; limitMessage?: string; onEnter: () => void; onLeave: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ left: 12, top: 12 });
  useLayoutEffect(() => {
    const { width, height } = ref.current!.getBoundingClientRect();
    const preferred = rect.top >= height + 12 ? rect.top - height : rect.bottom;
    setPosition({
      left: Math.max(12, Math.min(rect.left, window.innerWidth - width - 12)),
      top: Math.max(12, Math.min(preferred, window.innerHeight - height - 12)),
    });
  }, [rect, limitMessage, entry]);
  return createPortal(<div ref={ref} id={id} className="hover-preview" role="tooltip" style={position}
    onPointerEnter={onEnter} onPointerLeave={onLeave}>
    <div className="preview-top"><ShieldCheck aria-hidden="true" size={18} /><strong>{harm ? (limited ? 'Partial review' : 'Harm score') : 'Assessment limits'}</strong>
      {harm && <b style={{color: severityInk(harm.level)}}>{harm.score}/100 · {severityLabel[harm.level]}</b>}
    </div>
    {rating && <FactualityLabel entry={entry} rating={rating} />}
    {limitMessage && <p className="preview-limit">{limitMessage}</p>}
  </div>, document.body);
}

function editorialMeaning(label?: string) {
  if (label === 'no') return 'Disputed';
  if (label === 'Sorta true') return 'Mixed evidence';
}

export function CardScore({ item, review, pravda, factualityPoints, replyScore, onOpen }: {
  item: Post; review?: Review | null; pravda?: boolean; factualityPoints?: number; replyScore?: boolean;
  onOpen: (section: ReviewSection) => void;
}) {
  const entry = useMemo<ReviewEntry | undefined>(() => review ? {status: 'done', result: review} : undefined, [review]);
  const [hover, setHover] = useState<{rect: DOMRect; limits: boolean} | null>(null);
  const scoreId = useId();
  const limitsId = useId();
  const tooltipId = hover?.limits ? limitsId : scoreId;
  const group = useRef<HTMLDivElement>(null);
  const pinned = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const reading = reviewReading(item, review);
  const limited = reading.scoreState !== 'assessed';
  const harm = displayHarm(review, reading);
  const rating = review?.fact_check ? factualityRating(item, review.fact_check, pravda) : undefined;
  const combined = review?.harm_composition?.status === 'complete';
  const contentOnly = unresolved(entry);
  const label = !harm ? 'Assessment limits' : replyScore ? (limited ? 'Reply harm · partial review' : 'Reply harm')
    : limited ? 'Harm · partial review' : contentOnly || !combined ? 'Content harm' : 'Combined harm';
  const verdictMeaning = pravda ? editorialMeaning(rating?.label) : undefined;
  const scoreDescription = harm ? `${label}, ${severityLabel[harm.level]} harm, ${harm.score} out of 100` : 'Assessment limits';
  const limitMessage = limited ? [harm ? 'This score covers only harm the review could document.'
    : 'There is too little evidence to give this item a harm score.', reading?.scoreLimit].filter(Boolean).join(' ') : undefined;
  const hide = useCallback(() => { clearTimeout(timer.current); pinned.current = false; setHover(null); }, []);
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (!hover) return;
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') hide(); };
    const scroll = (event: Event) => {
      if (!(event.target instanceof Node) || !document.getElementById(tooltipId)?.contains(event.target)) hide();
    };
    const outside = (event: Event) => {
      if (event.target instanceof Node && !group.current?.contains(event.target) && !document.getElementById(tooltipId)?.contains(event.target)) hide();
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    window.addEventListener('keydown', escape);
    window.addEventListener('scroll', scroll, true);
    window.addEventListener('resize', hide);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
      window.removeEventListener('keydown', escape);
      window.removeEventListener('scroll', scroll, true);
      window.removeEventListener('resize', hide);
    };
  }, [hover, hide, tooltipId]);
  function preview(limits: boolean) {
    clearTimeout(timer.current);
    if (pinned.current) return;
    timer.current = setTimeout(() => {
      if (group.current && !document.querySelector('dialog[open]')) setHover({rect: group.current.getBoundingClientRect(), limits});
    }, 250);
  }
  function leave() {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      if (!pinned.current && !group.current?.matches(':hover, :focus-within') && !document.getElementById(tooltipId)?.matches(':hover')) hide();
    }, 180);
  }
  return <>
    <div className={'card-ratings' + (factualityPoints != null ? ' ranked-by-factuality' : '')} role="group" aria-label="Harm and factuality ratings">
      {factualityPoints != null && <button type="button" className="rank-factuality-risk" aria-haspopup="dialog"
        aria-label={`Factuality risk ${factualityPoints} out of 60. View claims and sources`} onClick={modalTrigger(() => onOpen('facts'))}>
        <span>Factuality risk</span> <strong>{factualityPoints}<small>/60</small></strong>
      </button>}
      <div ref={group} className="rank-score-group" onPointerLeave={leave} onBlur={leave}>
        <button type="button" className={`rank-score rank-level-${harm?.level || 'pending'}`} data-testid="harm-meter"
          style={{color: harm ? severityInk(harm.level) : undefined}}
          onPointerEnter={event => { if (event.pointerType === 'mouse') preview(false); }}
          onFocus={event => { if (event.target.matches(':focus-visible')) preview(false); }}
          aria-haspopup="dialog" aria-describedby={hover && !hover.limits ? scoreId : undefined}
          aria-label={`${scoreDescription}.${rating ? ` Factuality: ${rating.label}.` : ''} View score and fact check`}
          onClick={modalTrigger(() => { hide(); onOpen('harm'); })}>
          {harm ? <><span className="rank-score-value"><strong>{harm.score}</strong><small>/100</small><span className="rank-score-tier"> · {severityLabel[harm.level]} {replyScore ? 'reply harm' : !combined || contentOnly ? 'content harm' : 'harm'}</span></span>
            {limited && <span>Partial review</span>}</> : <span>Assessment limits</span>}
        </button>
        {limited && <button type="button" className="score-limit-help" aria-label={harm ? 'Explain partial review' : 'Explain assessment limits'}
          aria-expanded={!!hover?.limits} aria-controls={limitsId} aria-describedby={limitsId}
          onPointerEnter={event => { if (event.pointerType === 'mouse') preview(true); }}
          onFocus={event => { if (event.target.matches(':focus-visible')) preview(true); }}
          onClick={() => {
            if (pinned.current) { hide(); return; }
            clearTimeout(timer.current);
            pinned.current = true;
            if (group.current) setHover({rect: group.current.getBoundingClientRect(), limits: true});
          }}><Info size={17} aria-hidden="true" /></button>}
      </div>
      {rating && <button type="button" className="fact-trigger card-fact-trigger" aria-haspopup="dialog" onClick={modalTrigger(() => onOpen('facts'))}
        aria-label={`Factuality: ${rating.label}. View fact check and sources`}
        aria-description={verdictMeaning}
        title={verdictMeaning}>
        <FactBadge entry={entry} {...rating} />
      </button>}
    </div>
    {limited && !hover?.limits && <span id={limitsId} hidden>{limitMessage}</span>}
    {hover && <HoverPreview id={tooltipId} rect={hover.rect} harm={harm} limited={limited} entry={entry} rating={rating}
      limitMessage={hover.limits ? limitMessage : undefined}
      onEnter={() => clearTimeout(timer.current)} onLeave={leave} />}
  </>;
}

function FactualityLabel({ entry, rating }: { entry?: ReviewEntry; rating: ReturnType<typeof factualityRating> }) {
  const meaning = editorialMeaning(rating.label);
  const label = meaning ? `${rating.label} · ${meaning}` : rating.label;
  return <span className="factuality-label"><span className="card-fact-label">Factuality: </span><FactBadge entry={entry} {...rating} label={label} showIcon={false} /></span>;
}

export function ReviewDialog({ item, parent, entry, rankingContext, callback, section = 'overview', onClose }: {
  item: Post; parent?: Post; entry?: ReviewEntry; rankingContext?: RankingContext; callback?: ArchiveCallback;
  section?: ReviewSection; onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const comment = !!parent || rankingContext?.category === 'commenters';
  const scoreDetails = useRef<HTMLDetailsElement>(null);
  const originalDetails = useRef<HTMLDetailsElement>(null);
  const fact = entry?.result?.fact_check;
  const images = (item.media_attachments || []).filter(m => m.type === 'image');
  const review = entry?.result;
  const reading = reviewReading(item, review);
  const {note, scoreState} = reading;
  const harm = review?.harm;
  const scored = !!displayHarm(review, reading);
  const scoreRationale = scored && harm ? publicExplanation(review?.content_harm?.rationale || harm.rationale)
    : note?.kind !== 'limitation' && note?.text !== reading.scoreLimit ? note?.text : undefined;
  const attributed = new Set(groundedFindings(item, review));
  const claimCount = fact?.claims.length ?? 0;
  const sharedUncertainty = (fact?.claims.filter(claim => claim.verdict === 'unverifiable').length ?? 0) > 1;
  const hasFacts = !!fact;
  const account = item.account.acct || item.account.username;
  const originalText = cleanText(item.content_text);
  const busy = !entry || entry.status === 'queued' || entry.status === 'checking';
  function showSection(target: 'facts' | 'harm') {
    if (target === 'harm' && scoreDetails.current) scoreDetails.current.open = true;
    const panel = ref.current?.querySelector<HTMLElement>(`#review-${target}`);
    panel?.focus({preventScroll: true});
    panel?.scrollIntoView({block: 'start'});
  }
  function showOriginal() {
    if (originalDetails.current) {
      originalDetails.current.open = true;
      originalDetails.current.querySelector('summary')?.focus({ preventScroll: true });
      originalDetails.current.scrollIntoView({ block: 'start' });
    }
  }
  useModal(ref);
  useLayoutEffect(() => {
    if (section !== 'overview') showSection(section);
  }, [section, hasFacts, !!harm]);
  const extraSources = review?.christlike?.signals.flatMap(signal => signal.fact_source_url
    ? [{url: signal.fact_source_url, title: ''}] : []);
  return createPortal(<dialog ref={ref} className="review-dialog" aria-labelledby="review-title" onCancel={onClose} onClick={dismissOnBackdrop(onClose)}>
    <div className="dialog-grip" />
    <header className="dialog-header"><h2 id="review-title">{comment ? 'Comment review' : 'Post review'} · @{item.account.acct || item.account.username || 'unknown'}</h2><button className="icon-button" onClick={onClose} aria-label="Close review"><X aria-hidden="true" size={21} /></button></header>
    <SourceProvider fact={fact} extra={extraSources}><div className="dialog-body">
      {rankingContext && <RankingDetails context={rankingContext} />}
      <section aria-label="Review at a glance"><ActualTruth post={item} entry={entry} /></section>
      {hasFacts && <nav className="review-jumps" aria-label="Review sections"><button onClick={() => showSection('facts')}>
        Claims and sources <span>{claimCount}</span></button>{harm && <button onClick={() => showSection('harm')}>{scored ? 'Score breakdown' : 'Assessment limits'}</button>}</nav>}
      {(!comment || parent) && <SecondAnalysis key={`${fact?.checked_at}/${review?.harm_composition?.graded_at}`} item={item} parent={parent} />}
      {harm && <section id="review-harm" className={`harm-detail level-${scored ? harm.level : 'pending'}`} aria-label="Detailed harm score" tabIndex={-1}>
        <div className="detail-label"><h3><ShieldCheck aria-hidden="true" size={17} /> {scored ? (scoreState === 'limited' ? 'Harm · partial review' : 'Harm score') : 'Assessment limits'}</h3>{scored && <span className="detail-score" style={{color: severityInk(harm.level)}}>{harm.score}<small> / 100 · {severityLabel[harm.level]}</small></span>}</div>
        {scored && <Meter harm={harm} large />}
        {fact && <FactualityLabel entry={entry} rating={factualityRating(item, fact, rankingContext?.category === 'untruthful')} />}
        {(scoreRationale || scored || unresolved(entry)) && <details ref={scoreDetails} className="score-details explanation-panel"><summary>{scored ? 'Score calculation' : 'What was assessed'}</summary>
          {scoreRationale && <p className="score-rationale">{scoreRationale}</p>}
          {(scored || unresolved(entry)) && <HarmBreakdown harm={harm} entry={entry} scored={scored} />}
          {scored && !!harm.categories.length && <div className="category-list">{harm.categories.map(category => <span key={category}>{category.replaceAll('_', ' ')}</span>)}</div>}
        </details>}
      </section>}
      <ReviewTargets findings={attributed} />
      <ChristianAlignment assessment={review?.christlike} contentLevel={review?.content_harm?.level ?? fact?.content_harm.level} />
      {!!originalText.trim() && <details ref={originalDetails} className="original-item"><summary>Read the original {comment ? 'comment' : 'post'}{account && ` · @${account}`}</summary>
        <TextContent text={item.content_text} entry={entry} author={account} asQuote />
      </details>}
      <ReviewAttachments item={item} entry={entry} />
      {callback && <CallbackLink callback={callback} />}
      {hasFacts && <section id="review-facts" className="fact-detail" aria-label="Detailed fact check" tabIndex={-1}>
        <div className="section-label"><BookOpen aria-hidden="true" size={16} /><h3>Fact check</h3>{claimCount > 1 ? <ClaimTally entry={entry} /> : <FactBadge entry={entry} {...factualityRating(item, fact)} />}</div>
        <p className="checked-date"><Clock3 aria-hidden="true" size={13} /> Checked {fullDate(fact.checked_at)}</p>
        {!claimCount && <p>{publicExplanation(fact.summary)}</p>}
          {fact.claims.map((claim, i) => {
            const research = fact.claim_research?.find(check => check.claim_index === i);
            const points = entry?.result?.harm_composition?.contributions?.find(contribution => contribution.claim_index === i)?.base_points;
            const explanation = claimExplanation(claim, research);
            const shared = sharedUncertainty && claim.verdict === 'unverifiable' && research?.status === 'inconclusive';
            const [reason, ...context] = shared && explanation !== 'The public records reviewed do not settle this claim.'
              ? reportSentences(explanation) : [];
            return <div className="claim" key={i}>
            <div className="claim-card-heading"><span>CLAIM {i + 1} OF {fact.claims.length}</span><span className={`claim-verdict verdict-${claim.verdict}`} style={{color: factualityColor(claim.verdict, points)}}>{claimVerdict(fact, i)}</span></div>
            <ClaimPassage claim={claim.claim} item={item} fact={fact} onShowOriginal={showOriginal} />
            {research?.rebuttal ? <ContextualRebuttal report={research.rebuttal} /> : shared ? <>
              {reason && <p>{reason}</p>}
              {context.length > 0 && <details className="claim-assessment explanation-panel"><summary>More on this claim</summary><p>{context.join(' ')}</p></details>}
            </> : claim.verdict === 'unverifiable' && research?.status !== 'inconclusive'
              ? <p>{explanation}</p> : <details className="claim-assessment explanation-panel"><summary>Why this verdict</summary><p>{explanation}</p>
              {entry?.result?.harm_composition?.claim_indices.includes(i) && <p className="claim-contribution"><ShieldCheck aria-hidden="true" size={13} />Used in the factuality adjustment</p>}
            </details>}
            <SearchDetails research={research} />
            {!!fact.evidence_quotes?.some(q => q.claim_index === i) && <details className="evidence-quotes"><summary>Evidence passages</summary>{fact.evidence_quotes.filter(q => q.claim_index === i).map((q, index) => <figure key={index}><blockquote>{q.quote}</blockquote><figcaption><SourceRefs urls={[q.source_url]} /></figcaption></figure>)}</details>}
            {!research?.rebuttal && <SourceRefs urls={claim.source_urls} />}
          </div>; })}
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
          <SourceRefs urls={finding.source_urls} />
        </article>; })}
      </details></section>}
      {!!fact?.content_harm?.limitations.length && <section className="review-limitations" aria-label="Review limitations"><details className="limitations-details explanation-panel"><summary>{fact.claim_research?.some(check => check.status === 'concluded') ? 'Limits recorded at the original check' : 'Limits of this review'} <span>{fact.content_harm.limitations.length}</span></summary><ul>{fact.content_harm.limitations.map((limit, i) => <li key={i}>{limit}</li>)}</ul></details></section>}
      <Engagement item={item} />
      <details className="review-tools explanation-panel">
        <summary>Review tools</summary>
        {fact && <p>{fact.model}{images.length ? ` · ${fact.images_included} images assessed` : ''}</p>}
        {(!comment || parent) && <div className="dialog-actions">{fact && <button className="secondary-button" disabled={busy} onClick={() => reviews.enqueue(item, parent, true, true)}><RefreshCw aria-hidden="true" size={14} />Regrade saved score</button>}<button className="secondary-button" disabled={busy} onClick={() => reviews.enqueue(item, parent, true)}><RefreshCw aria-hidden="true" size={14} />{fact ? 'Recheck sources' : 'Retry review'}</button></div>}
      </details>
    </div></SourceProvider>

  </dialog>, document.body);
}
