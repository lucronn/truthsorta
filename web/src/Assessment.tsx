import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { quoteAlreadyShown, ReviewContext } from './ActualTruth';
import { ArrowLeft, BookOpen, Info, RefreshCw, ShieldCheck, X } from 'lucide-react';
import { reviews, safeUrl } from './api';
import { dismissOnBackdrop, modalTrigger, useModal } from './useModal';
import { ChristianAlignment, Judgement, type Teaching } from './ChristianAlignment';
import { articleVerdict, claimRisk, claimRiskLabel, claimTallies, hasConclusionEvidence, materialClaimIndices, publicExplanation, type FactualityRating } from './claimResearch';
import { PassageOpener, resolvePassage } from './PassageReview';
import { accountHandle, commenterHash, reviewUrl, type PassageKey, type ReviewTarget } from './readerLinks';
import { ReviewLink } from './ReviewLink';
import { ClaimNotes, originalWording, ReviewedClaim, ReviewedFinding, SelectedPassage } from './ReviewEvidence';
import { CallbackLink } from './Editorial';
import { TextContent } from './PostContent';
import { Engagement, RankingDetails, ReviewAttachments, ReviewTargets } from './ReviewContext';
import { SecondAnalysis } from './SecondAnalysis';
import { SourceList, SourceProvider } from './ReviewSources';
import { scripturePassage } from './scriptureExcerpts';
import { cleanText, postDate } from './text';
import { displayHarm, factBrief, groundedFindings, factualityRating, factualityRisk, reviewReading } from './reviewStatus';
import './review-detail.css';
import { factualityColor, factualityRiskStrength, harmLevelForScore, severityInk, severityLabel, severityLevel } from './severity';
import type { ArchiveCallback, FactualityFactors, Harm, Post, RankingContext, Review, ReviewEntry, Source } from './types';
const fullDate = (value: string) => new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const unresolved = (entry?: ReviewEntry) => entry?.result?.harm_composition?.evidence_status === 'gaps' && entry.result.harm?.score === 0;
const initialClaims = 2;

function riskInk(points: number) {
  return severityInk(severityLevel(factualityRiskStrength(points, 60)));
}

function ClaimTally({ entry }: { entry?: ReviewEntry }) {
  const fact = entry?.result?.fact_check;
  if (!fact) return null;
  const contributions = entry?.result?.harm_composition?.contributions || [];
  return <span className="claim-tally" role="group" aria-label="Claim verdict summary">{claimTallies(fact, entry?.result).map(({indices, label, verdict}) => {
    const highest = Math.max(-1, ...indices.map(index => claimRisk(entry?.result, index)?.points
      ?? contributions.find(claim => claim.claim_index === index)?.base_points ?? -1));
    return <span className={`verdict-${verdict}`} key={label} style={{color: factualityColor(verdict, highest < 0 ? undefined : highest)}}><b>{indices.length}</b> {label}</span>;
  })}</span>;
}

export function Meter({ harm, large = false }: { harm?: Harm | null; large?: boolean }) {
  const style = harm ? {color: severityInk(harm.level)} : undefined;
  return <div className={`meter ${large ? 'meter-large' : ''} level-${harm?.level || 'pending'}`} style={style} aria-hidden="true">
    {Array.from({ length: 20 }, (_, i) => <i key={i} className={harm && i < Math.ceil(harm.score / 5) ? 'lit' : ''} />)}
  </div>;
}

function FactBadge({entry, label, verdict}: FactualityRating & {entry?: ReviewEntry}) {
  const review = entry?.result;
  const indices = materialClaimIndices(review?.fact_check);
  const risk = indices.length === 1 && claimRisk(review, indices[0]);
  const color = risk ? factualityColor(verdict, risk.points) : factualityColor(verdict, factualityRisk(review), 60);
  return <span className={`fact-badge verdict-${verdict}`} style={{color}}>{label}</span>;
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
      <span><b>{composition.factuality_adjustment}</b><small>Risk applied</small></span><em>{influence ? '+' : '='}</em>
      {influence && <><span><b>{authority}</b><small>Authority</small></span><em>=</em></>}
      <span className="formula-total"><b style={{color: severityInk(combinedLevel)}}>{composition.combined_score}<small className="formula-tier"> · {severityLabel[combinedLevel]}</small></b><small>Combined</small></span>
    </div>
    <p>{publicExplanation(composition.explanation)}</p></>}
    {composition.evidence_status === 'gaps' && <p className="evidence-gap"><Info aria-hidden="true" size={14} /><span><strong>Evidence gap{unresolved(entry) ? ' · Risk unresolved' : ''}.</strong> {evidenceNote || 'This calculation includes only risks supported by the available evidence.'}</span></p>}
      {influence && <p className="speaker-context"><strong>Speaker context.</strong> {composition.speaker!.potential_reach} {composition.speaker!.basis}</p>}
      {!!composition.contributions?.length && <details className="claim-calculation"><summary>How the claims contribute ({composition.contributions.length})</summary><ol>{composition.contributions.map(c => <li key={c.claim_index}>
        Claim {c.claim_index + 1} · {c.verdict === 'unverifiable' ? 'unsupported' : c.verdict} · {c.base_points} × {c.weight} = {Number(c.weighted_points.toFixed(2))} points
        {c.factors && <div className="claim-factors">{claimFactors(c.factors)}</div>}
      </li>)}</ol><p>Duplicate claims count once. We round the total.</p></details>}
      {!composition.contributions?.length && composition.claim_indices?.length > 0 && <p className="claim-contribution">
        Used in the factuality adjustment: {composition.claim_indices.map(index => 'Claim ' + (index + 1)).join(', ')}.
      </p>}
      {composition.graded_at && <p className="regraded-date">Regraded {fullDate(composition.graded_at)} · {composition.policy_version}</p>}
  </div>;
}

function HoverPreview({ id, rect, harm, limited, entry, rating, teaching, limitMessage, onEnter, onLeave }: {
  teaching?: Teaching;
  rating?: ReturnType<typeof factualityRating>; id: string; rect: DOMRect; harm?: Harm | null; limited: boolean; entry?: ReviewEntry; limitMessage?: string; onEnter: () => void; onLeave: () => void;
}) {
  const risk = factualityRisk(entry?.result);
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ left: 12, top: 12 });
  useLayoutEffect(() => {
    const { width, height } = ref.current!.getBoundingClientRect();
    // Keep the author links and review controls above the score strip accessible.
    const preferred = rect.bottom + height + 12 <= window.innerHeight ? rect.bottom : rect.top - height;
    setPosition({
      left: Math.max(12, Math.min(rect.left, window.innerWidth - width - 12)),
      top: Math.max(12, Math.min(preferred, window.innerHeight - height - 12)),
    });
  }, [rect, limitMessage, entry, teaching]);
  return createPortal(<div ref={ref} id={id} className="hover-preview" role="tooltip" style={position}
    onPointerEnter={onEnter} onPointerLeave={onLeave}>
    {teaching ? <>
      <div className="preview-top"><BookOpen aria-hidden="true" size={18} /><strong>{teaching.verse.label}</strong>
        <Judgement label={teaching.judgement.label} />
      </div>
      <p className="preview-limit">{teaching.observation.application || teaching.observation.behavior}</p>
    </> : <>
      <div className="preview-top"><ShieldCheck aria-hidden="true" size={18} /><strong>{harm ? (limited ? 'Partial review' : 'Harm score') : 'Assessment limits'}</strong>
        {harm && <b style={{color: severityInk(harm.level)}}>{harm.score}/100 · {severityLabel[harm.level]}</b>}
      </div>
      {risk != null && <div className="preview-top"><BookOpen aria-hidden="true" size={18} /><strong>Factuality risk</strong>
        <b style={{color: riskInk(risk)}}>{risk}/60</b>
      </div>}
      {rating && <FactualityLabel entry={entry} rating={rating} />}
      {limitMessage && <p className="preview-limit">{limitMessage}</p>}
    </>}
  </div>, document.body);
}

type PreviewKind = 'score' | 'judgement' | 'limits';

export function CardScore({ item, review, teaching, onOpen }: {
  item: Post; review: Review; teaching?: Teaching;
  onOpen: (target: ReviewTarget) => void;
}) {
  const entry = useMemo<ReviewEntry>(() => ({status: 'done', result: review}), [review]);
  const [hover, setHover] = useState<{rect: DOMRect; kind: PreviewKind} | null>(null);
  const previewId = useId();
  const limitsId = useId();
  const showingLimits = hover?.kind === 'limits';
  const tooltipId = showingLimits ? limitsId : previewId;
  const group = useRef<HTMLDivElement>(null);
  const pinned = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const reading = reviewReading(item, review);
  const limited = reading.scoreState !== 'assessed';
  const harm = displayHarm(review, reading);
  const rating = review.fact_check ? factualityRating(item, review.fact_check, review) : undefined;
  const risk = factualityRisk(review);
  const combined = review.harm_composition?.status === 'complete';
  const contentOnly = unresolved(entry);
  const label = limited ? 'Harm · partial review' : contentOnly || !combined ? 'Content harm' : 'Combined harm';
  const scoreDescription = harm ? `${label}, ${severityLabel[harm.level]} harm, ${harm.score} out of 100` : 'Assessment limits';
  const gradedClaims = !!review.harm_composition?.claim_risks?.length;
  const limitMessage = limited && gradedClaims && harm ? reading.scoreLimit || 'Includes risk from unsupported claims.'
    : limited ? [harm ? 'This score covers only harm the review could document.'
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
  function preview(kind: PreviewKind, anchor: HTMLElement) {
    clearTimeout(timer.current);
    if (pinned.current) return;
    timer.current = setTimeout(() => {
      if (anchor.isConnected && !document.querySelector('dialog[open]')) setHover({rect: anchor.getBoundingClientRect(), kind});
    }, 250);
  }
  function leave() {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      if (!pinned.current && !group.current?.matches(':hover, :focus-within') && !document.getElementById(tooltipId)?.matches(':hover')) hide();
    }, 180);
  }
  function previewEvents(kind: PreviewKind) {
    return {
      onPointerEnter: (event: React.PointerEvent<HTMLButtonElement>) => {
        if (event.pointerType === 'mouse') preview(kind, event.currentTarget);
      },
      onFocus: (event: React.FocusEvent<HTMLButtonElement>) => {
        if (event.currentTarget.matches(':focus-visible')) preview(kind, event.currentTarget);
      },
    };
  }
  function ratingButton(kind: 'score' | 'judgement') {
    return {
      ...previewEvents(kind),
      'aria-haspopup': 'dialog' as const,
      'aria-describedby': hover?.kind === kind ? previewId : undefined,
      onClick: modalTrigger(() => { hide(); onOpen(kind === 'judgement' ? 'judgement' : 'overview'); }),
    };
  }
  const scoreButton = ratingButton('score');
  return <>
    <div ref={group} className="card-ratings" role="group" aria-label="Harm and factuality ratings" onPointerLeave={leave} onBlur={leave}>
      <button type="button" className={`card-score rank-score rank-level-${harm?.level || 'pending'}`} data-testid="harm-meter"
        style={{color: harm ? severityInk(harm.level) : undefined}}
        aria-label={`${scoreDescription}.${rating ? ` Factuality: ${rating.label}.` : ''} View score and fact check`} {...scoreButton}>
        {harm ? <>
          <span className="rank-score-value"><strong>{harm.score}</strong><small>/100</small></span>{' '}
          <span className="score-caption">{severityLabel[harm.level]} {combined && !contentOnly ? 'harm' : 'content harm'}</span>
        </> : <span>Assessment limits</span>}
      </button>
      {rating && <button type="button" className="card-score card-fact-trigger"
        aria-label={`Factuality: ${rating.label}.${risk == null ? '' : ` Factuality risk ${risk} out of 60.`} View fact check and sources`}
        style={{color: risk == null ? undefined : riskInk(risk)}} {...scoreButton}>
        {risk != null ? <>
          <span className="rank-factuality-risk"><strong>{risk}</strong><small>/60</small></span>{' '}
          <span className="score-caption">Factuality risk</span>
        </> : <FactBadge entry={entry} {...rating} label={rating.isTally ? 'Mixed findings' : rating.label} />}
      </button>}
      {(teaching || limited) && <div className="card-rating-notes">
        {teaching && <button type="button" className="card-judgement"
          aria-label={`Biblical judgement: ${teaching.judgement.label}. Open scripture and comparison`} {...ratingButton('judgement')}>
          <BookOpen size={18} aria-hidden="true" />
          <Judgement label={teaching.judgement.label} />
        </button>}
        {limited && <button type="button" className="score-limit-help" aria-label={harm ? 'Explain partial review' : 'Explain assessment limits'}
          aria-expanded={showingLimits} aria-controls={limitsId} aria-describedby={limitsId}
          {...previewEvents('limits')}
          onClick={event => {
            if (pinned.current) { hide(); return; }
            clearTimeout(timer.current);
            pinned.current = true;
            setHover({rect: event.currentTarget.getBoundingClientRect(), kind: 'limits'});
          }}><Info size={17} aria-hidden="true" /></button>}
      </div>}
    </div>
    {limited && !showingLimits && <span id={limitsId} hidden>{limitMessage}</span>}
    {hover && <HoverPreview id={tooltipId} rect={hover.rect} harm={harm} limited={limited} entry={entry} rating={rating}
      teaching={hover.kind === 'judgement' ? teaching : undefined} limitMessage={showingLimits ? limitMessage : undefined}
      onEnter={() => clearTimeout(timer.current)} onLeave={leave} />}
  </>;
}

function FactualityLabel({ entry, rating }: { entry?: ReviewEntry; rating: ReturnType<typeof factualityRating> }) {
  const label = rating.label === 'Sorta true' ? 'Sorta true · Mixed evidence' : rating.label;
  return <span className="factuality-label"><span className="card-fact-label">Factuality: </span><FactBadge entry={entry} {...rating} label={label} /></span>;
}

export function ReviewDialog({item, parent, entry, rankingContext, callback, passage, focusClaim, focusJudgement, onTarget, onClose}: {
  item: Post; parent?: Post; entry?: ReviewEntry; rankingContext?: RankingContext; callback?: ArchiveCallback;
  passage?: PassageKey; focusClaim?: number; focusJudgement?: boolean;
  onTarget: (target: ReviewTarget) => void; onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const [appendixOpen, setAppendixOpen] = useState(false);
  const [secondSources, setSecondSources] = useState<Source[]>([]);
  const comment = !!parent || rankingContext?.category === 'commenters';
  const review = entry?.result;
  const fact = review?.fact_check;
  const selected = useMemo(() => resolvePassage(passage, item, review), [passage, item, review]);
  const excerpts = useMemo(() => !selected && fact ? fact.claims.map((_, index) => originalWording(fact, index, item)) : [], [selected, fact, item]);
  const reading = reviewReading(item, review);
  const {note, scoreState} = reading;
  const harm = review?.harm;
  const scored = !!displayHarm(review, reading);
  const scoreRationale = scored && harm ? publicExplanation(review?.content_harm?.rationale || harm.rationale)
    : note?.kind !== 'limitation' && note?.text !== reading.scoreLimit ? note?.text : undefined;
  const attributed = new Set(groundedFindings(item, review));
  const indices = selected?.passage.claims.map(c => c.index) ?? materialClaimIndices(fact);
  const noteIndices = selected ? indices : fact?.claims.map((_, index) => index) ?? [];
  const focusBackground = focusClaim != null && fact?.context_claim_indices?.includes(focusClaim);
  const claimCount = indices.length;
  const first = indices[0];
  const rating = fact && factualityRating(item, fact, review);
  const risk = factualityRisk(review);
  const singleRisk = claimCount === 1 ? claimRiskLabel(review, first) : undefined;
  const articleRating = fact && claimCount === 1 ? {
    label: singleRisk ?? articleVerdict(fact, first),
    verdict: hasConclusionEvidence(fact, first) ? fact.claims[first].verdict : 'unverifiable' as const,
  } : rating;
  const verdictSummary = fact && claimCount > 1
    ? claimTallies(fact, review).map(group => group.indices.length + ' ' + group.label).join(' · ') : articleRating?.label;
  const harmTier = harm && severityLabel[harm.level] + (review?.harm_composition?.status === 'complete' && !unresolved(entry) ? ' harm' : ' content harm');
  const findings = selected?.passage.findings ?? fact?.content_harm.findings.map((finding, index) => ({finding, index})) ?? [];
  const sourceSelection = selected ? {claims: indices, findings: findings.map(f => f.index)} : undefined;
  const extraSources: Source[] = [];
  if (!selected && appendixOpen) {
    for (const signal of review?.christlike?.signals ?? []) {
      const url = scripturePassage(signal.scripture.reference)?.url || safeUrl(signal.scripture.url);
      if (url) extraSources.push({url, title: signal.scripture.reference});
      if (signal.fact_source_url) extraSources.push({url: signal.fact_source_url, title: ''});
    }
    const speaker = review?.harm_composition?.speaker;
    if (speaker?.role === 'us_president' && speaker.role_source) extraSources.push({url: speaker.role_source, title: 'Presidential role'});
    extraSources.push(...secondSources);
  }
  const account = accountHandle(item.account);
  const author = account ? '@' + account : item.account.display_name || 'Unknown account';
  const profile = comment && commenterHash(item.account);
  const linkTarget = selected && passage ? passage : focusJudgement ? 'judgement' : 'overview';
  const href = comment && !parent ? undefined : reviewUrl(parent?.id ?? item.id, parent ? item.id : undefined, linkTarget, focusClaim);
  const busy = !entry || entry.status === 'queued' || entry.status === 'checking';
  useModal(ref);
  useLayoutEffect(() => {
    const body = ref.current?.querySelector('.dialog-body');
    const teaching = focusJudgement && !passage ? body?.querySelector<HTMLDetailsElement>('details.christian-alignment') : null;
    const background = focusBackground && !passage ? body?.querySelector<HTMLElement>(`[data-context-claim="${focusClaim}"]`) : null;
    const target = teaching || background;
    const appendix = target?.closest<HTMLDetailsElement>('details.review-appendix');
    if (body && target && appendix) {
      appendix.open = true;
      if (teaching) teaching.open = true;
      setAppendixOpen(true);
      (teaching?.querySelector('summary') || background)?.focus({preventScroll: true});
      body.scrollTop += target.getBoundingClientRect().top - body.getBoundingClientRect().top - 12;
      return;
    }
    setAppendixOpen(false);
    if (body) body.scrollTop = 0;
    closeButton.current?.focus({preventScroll: true});
  }, [passage, focusClaim, focusBackground, focusJudgement]);

  const findingRows = findings.map(({finding, index}) => <ReviewedFinding key={index} finding={finding}
    verified={attributed.has(finding)} passage={selected?.passage} />);
  const leadClaims: number[] = [];
  if (!selected && fact) {
    if (focusClaim != null && indices.includes(focusClaim)) leadClaims.push(focusClaim);
    if (indices.length > initialClaims) {
      const checks = factBrief(fact, review).checked.filter(claim => claim.verdict !== 'supported');
      const unsupported = indices.flatMap(index => {
        const risk = claimRisk(review, index);
        return risk ? [{index, priority: risk.points}] : [];
      });
      const leads = [...checks, ...unsupported].sort((a, b) => b.priority - a.priority || a.index - b.index);
      for (const check of fact.claim_research ?? []) {
        if (check.rebuttal?.status === 'disputed_context' && indices.includes(check.claim_index)) leadClaims.push(check.claim_index);
      }
      leadClaims.push(...leads.map(claim => claim.index));
    }
  }
  const articleOrder = [...new Set([...leadClaims, ...indices])];
  const excerptKeys = articleOrder.map(index => {
    const text = excerpts[index];
    return text?.quote.scope === 'passage' ? JSON.stringify([text.quote.text, text.quote.context, text.image?.transcript.image_index]) : undefined;
  });
  const sharedQuotes = new Set<number>();
  const seenReports = new Set<string>();
  const claimRows = fact && review ? articleOrder.map((index, position) => {
    const claim = fact.claims[index];
    const excerptKey = excerptKeys[position];
    const continuesQuote = !!excerptKey && position !== initialClaims && excerptKeys[position - 1] === excerptKey;
    const sharedQuote = continuesQuote || !!excerptKey && position + 1 !== initialClaims && excerptKeys[position + 1] === excerptKey;
    if (sharedQuote) sharedQuotes.add(index);
    const key = articleVerdict(fact, index) + '/' + publicExplanation(claim.explanation);
    const showReport = !seenReports.has(key) || !claim.explanation.trim();
    seenReports.add(key);
    return <ReviewedClaim key={index} item={item} fact={fact} review={review} index={index}
      passage={selected?.passage} wording={excerpts[index]} continuesQuote={continuesQuote} sharedQuote={sharedQuote}
      showVerdict={!!selected || claimCount > 1} showReport={showReport} foldLongQuote={position < initialClaims} />;
  }) : [];
  return createPortal(<dialog ref={ref} className="review-dialog" aria-labelledby="review-title" aria-describedby="review-byline"
    onCancel={event => { event.preventDefault(); onClose(); }} onClick={dismissOnBackdrop(onClose)}>
    <div className="dialog-grip" />
    <header className="dialog-header"><div>
      <h2 id="review-title">Review &amp; sources</h2>
      <p id="review-byline">{comment ? 'Reply by ' : ''}{profile ? <a href={profile}>{author}</a> : author}
        {item.created_at && <> · <time dateTime={item.created_at}>{postDate(item.created_at)}</time></>}</p>
    </div>
      {href && <ReviewLink key={href} href={href} compact />}
      <button ref={closeButton} type="button" className="icon-button" onClick={onClose} aria-label="Close review"><X aria-hidden="true" size={21} /></button>
    </header>
    <PassageOpener.Provider value={onTarget}><SourceProvider fact={fact} selection={sourceSelection} extra={extraSources} originalItem={item}>
      <div key={passage ?? (focusJudgement ? 'judgement' : 'overview')} className={'dialog-body' + (selected ? ' scoped-review' : '')}>
        {selected && <button className="text-button whole-review" type="button" onClick={() => onTarget('overview')}><ArrowLeft size={15} aria-hidden="true" />Whole review</button>}
        {passage && !selected && <p className="small-note" role="status">This passage has changed since the link was saved. Showing the current review.</p>}
        <article className="review-article" aria-label={selected ? 'Passage review' : 'The Actual Truth'} data-testid={selected ? undefined : 'actual-truth'}>
          {!selected && <div className="article-ratings">
            {harm && <span className="article-harm" style={scored ? {color: severityInk(harm.level)} : undefined}>
              {scored ? <><strong>{harm.score}/100</strong> · {harmTier}</> : 'Assessment limits'}
            </span>}
            {risk != null && !singleRisk && <span className="article-risk" style={{color: riskInk(risk)}}><strong>{risk}/60</strong> · Factuality risk</span>}
            {articleRating && <span className="article-verdict" role="group" aria-label={verdictSummary}>
              {claimCount > 1 ? `${claimCount} claims` : <FactBadge entry={entry} {...articleRating} />}
            </span>}
          </div>}
          {selected && <SelectedPassage {...selected} showAttribution={!passage?.startsWith('text-')} />}
          <section id="review-facts" aria-label="Detailed fact check">
            {claimRows.slice(0, initialClaims)}
            {!selected && <ReviewContext reading={reading} fact={fact} waiting={busy}
              quoteInArticle={quoteAlreadyShown(note?.quote, articleOrder.slice(0, initialClaims).flatMap(index => {
                const quote = excerpts[index]?.quote;
                return quote?.scope === 'passage' ? [quote.text] : [];
              }))} />}
            {claimRows.length > initialClaims && <details className="more-claims">
              <summary>{claimRows.length - initialClaims} more {claimRows.length - initialClaims === 1 ? 'claim' : 'claims'}</summary>{claimRows.slice(initialClaims)}
            </details>}
          </section>
          {selected && findingRows}
        </article>
        <details className="review-appendix" onToggle={event => setAppendixOpen(event.currentTarget.open)}>
          <summary>Review details</summary>
          {fact?.checked_at && <p className="checked-date">Checked <time dateTime={fact.checked_at}>{fullDate(fact.checked_at)}</time></p>}
          {!selected && claimCount > 1 && <ClaimTally entry={entry} />}
          {fact && noteIndices.map(index => <ClaimNotes key={index} review={review} fact={fact} index={index} item={item}
            passage={selected?.passage} wording={excerpts[index]} sharedQuote={sharedQuotes.has(index)} />)}
        {selected && fact && <details className="passage-shading"><summary>Highlight key</summary>
          {!!selected.passage.findings.length && <p>Harm intensity reflects the item’s <strong>{severityLabel[fact.content_harm.level].toLowerCase()} content-harm level</strong>.</p>}
          {selected.passage.claims.some(c => c.claim.verdict === 'disputed' || c.claim.verdict === 'mixed') && <p>Factuality intensity follows the saved claim points or verdict.</p>}
          {selected.passage.claims.some(c => c.claim.verdict === 'unverifiable') && <p>A dashed outline marks an unsupported claim. A stronger glow indicates higher risk.</p>}
        </details>}
        {!selected && <>
          {harm && <section id="review-harm" className={'harm-detail level-' + (scored ? harm.level : 'pending')} aria-label="Detailed harm score">
            <div className="detail-label"><h3><ShieldCheck aria-hidden="true" size={17} />{scored ? (scoreState === 'limited' ? 'Harm · partial review' : 'Harm score') : 'Assessment limits'}</h3>
              {scored && <span className="detail-score" style={{color: severityInk(harm.level)}}>{harm.score}<small> / 100 · {severityLabel[harm.level]}</small></span>}</div>
            {scored && <Meter harm={harm} large />}
            {(scoreRationale || scored || unresolved(entry)) && <details className="score-details explanation-panel"><summary>{scored ? 'Score calculation' : 'What was assessed'}</summary>
              {scoreRationale && <p className="score-rationale">{scoreRationale}</p>}
              {(scored || unresolved(entry)) && <HarmBreakdown harm={harm} entry={entry} scored={scored} />}
              {scored && !!harm.categories.length && <div className="category-list">{harm.categories.map(category => <span key={category}>{category.replaceAll('_', ' ')}</span>)}</div>}
            </details>}
          </section>}
          {!!findings.length && <section className="context-findings" aria-label="Contextual harm findings"><details className="findings-details explanation-panel">
            <summary>Harm findings <span>{findings.length}</span></summary>{findingRows}
          </details></section>}
          <ReviewTargets findings={attributed} />
          <ChristianAlignment assessment={review?.christlike} contentLevel={review?.content_harm?.level ?? fact?.content_harm.level} />
          {rankingContext && <RankingDetails context={rankingContext} />}
          {!!cleanText(item.content_text).trim() && <details className="original-item"><summary>Read the original {comment ? 'comment' : 'post'}</summary>
            <TextContent text={item.content_text} entry={entry} asQuote />
          </details>}
          <ReviewAttachments item={item} entry={entry} />
          {callback && <CallbackLink callback={callback} />}
          {!!fact?.content_harm?.limitations.length && <section className="review-limitations" aria-label="Review limitations"><details className="limitations-details explanation-panel">
            <summary>{fact.claim_research?.some(check => check.status === 'concluded') ? 'Limits recorded at the original check' : 'Limits of this review'}</summary>
            <ul>{fact.content_harm.limitations.map((limit, i) => <li key={i}>{limit}</li>)}</ul></details></section>}
          {(!comment || parent) && <SecondAnalysis key={fact?.checked_at + '/' + review?.harm_composition?.graded_at} item={item} parent={parent} onSources={setSecondSources} />}
          <Engagement item={item} />
          <details className="review-tools explanation-panel"><summary>Review tools</summary>
            {fact && <p>{fact.model}{item.media_attachments.some(m => m.type === 'image') ? ' · ' + fact.images_included + ' images assessed' : ''}</p>}
            {(!comment || parent) && <div className="dialog-actions">{fact && <button className="secondary-button" disabled={busy} onClick={() => reviews.enqueue(item, parent, true, true)}><RefreshCw aria-hidden="true" size={14} />Regrade saved score</button>}
              <button className="secondary-button" disabled={busy} onClick={() => reviews.enqueue(item, parent, true)}><RefreshCw aria-hidden="true" size={14} />{fact ? 'Recheck sources' : 'Retry review'}</button></div>}
          </details>
        </>}
        </details>
        <SourceList />
      </div>
    </SourceProvider></PassageOpener.Provider>
  </dialog>, document.body);
}
