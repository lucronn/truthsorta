import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ExternalLink, Highlighter, X } from 'lucide-react';
import { safeUrl } from './api';
import { dismissOnBackdrop, useModal } from './useModal';
import { researchedVerdict, researchNote } from './claimResearch';
import { categoryKind, categoryName, highlightKinds, type Passage } from './passageAnnotations';
import { factualityColor } from './severity';
import type { FactReview } from './types';

export interface PassageSelection { passage: Passage; fact: FactReview; author?: string; attribution?: string; anchor: HTMLElement }
interface ActivePassage extends PassageSelection { mode: 'hover' | 'dialog'; rect: DOMRect }
interface PassageActions { preview: (selection: PassageSelection) => void; open: (selection: PassageSelection) => void; leave: () => void }
const PassageContext = createContext<PassageActions | null>(null);
const verdictLabel = { supported: 'Supported', disputed: 'Disputed', mixed: 'Mixed evidence', unverifiable: 'Not verified', opinion: 'Opinion', satire: 'Satire' };
const levelLabel = { none: 'Minimal', low: 'Low', medium: 'Moderate', high: 'High', critical: 'Critical' };

export function usePassageReview() {
  const actions = useContext(PassageContext);
  if (!actions) throw new Error('PassageProvider is required');
  return actions;
}

export function PassageProvider({ children }: { children: ReactNode }) {
  const [active, setActive] = useState<ActivePassage | null>(null);
  const showTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const cancel = useCallback(() => { clearTimeout(showTimer.current); clearTimeout(hideTimer.current); }, []);
  const close = useCallback(() => { cancel(); setActive(null); }, [cancel]);
  const leave = useCallback(() => {
    cancel(); hideTimer.current = setTimeout(() => setActive(value => value?.mode === 'hover' ? null : value), 220);
  }, [cancel]);
  const preview = useCallback((selection: PassageSelection) => {
    cancel();
    if (document.querySelector('dialog[open]')) return;
    showTimer.current = setTimeout(() => {
      if (selection.anchor.isConnected && !document.querySelector('dialog[open]')) setActive({ ...selection, mode: 'hover', rect: selection.anchor.getBoundingClientRect() });
    }, 250);
  }, [cancel]);
  const open = useCallback((selection: PassageSelection) => {
    cancel();
    selection.anchor.focus({ preventScroll: true });
    setActive({ ...selection, mode: 'dialog', rect: selection.anchor.getBoundingClientRect() });
  }, [cancel]);
  useEffect(() => {
    window.addEventListener('hashchange', close);
    return () => { window.removeEventListener('hashchange', close); cancel(); };
  }, [cancel, close]);
  const actions = useMemo(() => ({ preview, open, leave }), [preview, open, leave]);
  return <PassageContext.Provider value={actions}>{children}{active && (active.mode === 'hover'
    ? <PassagePreview selection={active} onClose={close} onEnter={cancel} onLeave={leave} onOpen={() => open(active)} />
    : <PassageDialog selection={active} onClose={close} />)}</PassageContext.Provider>;
}

function PassageSources({ urls, fact }: { urls: string[]; fact: FactReview }) {
  const safe = [...new Set(urls)].filter(url => safeUrl(url));
  if (!safe.length) return null;
  return <div className="passage-sources">{safe.map(url => <a key={url} href={safeUrl(url)} target="_blank" rel="noreferrer"><ExternalLink size={13} aria-hidden="true" /><span>{fact.sources.find(s => s.url === url)?.title || new URL(url).hostname}</span></a>)}</div>;
}

function PassageBody({ selection }: { selection: PassageSelection }) {
  const { passage, fact, author, attribution } = selection;
  const contexts = [...new Set(passage.claims.map(c => c.context).filter((c): c is string => !!c && c !== passage.text))];
  return <div className="passage-body">
    <div className="passage-type-list">{passage.signals.map(signal => <span key={signal.kind} className={`passage-kind kind-${signal.kind}`}>{highlightKinds[signal.kind].label}{signal.uncertain && signal.kind !== 'uncertain' ? ' · possible' : ''}</span>)}</div>
    <div className="passage-attribution">{attribution || `Original wording${author ? ` · @${author}` : ''}`}</div>
    <blockquote className="selected-passage"><span>{passage.text}</span></blockquote>
    {!!contexts.length && <details className="passage-context"><summary>Preceding context</summary>{contexts.map(context => <blockquote key={context}>{context}</blockquote>)}</details>}
    {passage.findings.map(({finding, index}) => <section className="passage-finding" key={`finding-${index}`}>
      <div className="passage-finding-heading"><h3 className={`kind-${categoryKind(finding.category)}`}>{categoryName(finding.category)}</h3><span className={finding.status === 'possible' ? 'possible-finding' : ''}>{finding.status === 'possible' ? 'Possible interpretation' : 'Identified'} · {finding.confidence} confidence</span></div>
      {finding.target && <p className="passage-target"><strong>Target:</strong> {finding.target}</p>}
      <p>{finding.explanation}</p>
      {finding.intent_evidence && <p><strong>Intent evidence:</strong> {finding.intent_evidence}</p>}
      {finding.campaign_scope && <p className="passage-caveat">{({mobilization_call: 'A call to mobilize harassment; participation is not established.', observed_repetition: 'Repeated text observed; coordination is not established.', documented_campaign: 'Campaign context is supported by the cited evidence.'})[finding.campaign_scope]}</p>}
      <PassageSources urls={finding.source_urls} fact={fact} />
    </section>)}
    {passage.claims.map(({claim, index, points}) => {
      const research = fact.claim_research?.find(check => check.claim_index === index && check.status !== 'incomplete');
      return <section className="passage-claim" key={`claim-${index}`}>
      <h3><span className={`claim-verdict verdict-${claim.verdict}`} style={{color: factualityColor(claim.verdict, points)}}>{researchedVerdict(claim.verdict, research) || verdictLabel[claim.verdict]}</span></h3>
      {claim.claim.trim() !== passage.text.trim() && <p className="passage-assertion"><strong>Reviewed assertion · paraphrase:</strong> {claim.claim}</p>}
      <p>{claim.explanation}</p>
      {research && <p className="passage-caveat">{researchNote(research)}</p>}
      {claim.verdict === 'unverifiable' && <p className="passage-caveat">Not verified does not mean false.</p>}
      <PassageSources urls={claim.source_urls} fact={fact} />
      {!!fact.evidence_quotes?.some(q => q.claim_index === index) && <details className="passage-context"><summary>Evidence passages</summary>{fact.evidence_quotes.filter(q => q.claim_index === index).map((q, i) => <figure key={i}><blockquote>{q.quote}</blockquote><PassageSources urls={[q.source_url]} fact={fact} /></figure>)}</details>}
    </section>; })}
    <details className="passage-shading"><summary>How to read the color intensity</summary>
      {!!passage.findings.length && <p>Harm intensity uses the saved item’s <strong>{levelLabel[fact.content_harm.level].toLowerCase()} content-harm level</strong>. This passage has no separate numerical score. Confidence and possible interpretations are shown separately.</p>}
      {passage.claims.some(c => c.claim.verdict === 'disputed' || c.claim.verdict === 'mixed') && <p>Factuality color follows the claim’s saved points. Older reviews without points use their saved verdict.</p>}
      {passage.claims.some(c => c.claim.verdict === 'unverifiable') && <p>Slate marks unresolved evidence, not established misinformation.</p>}
    </details>
    <p className="passage-date">Saved review · {new Date(fact.checked_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}</p>
  </div>;
}

function PassagePreview({ selection, onClose, onEnter, onLeave, onOpen }: { selection: ActivePassage; onClose: () => void; onEnter: () => void; onLeave: () => void; onOpen: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ top: 12, left: 12 });
  useLayoutEffect(() => {
    const rect = ref.current!.getBoundingClientRect();
    setPosition({ left: Math.max(12, Math.min(selection.rect.left, innerWidth - rect.width - 12)), top: selection.rect.bottom + rect.height + 10 < innerHeight - 12 ? selection.rect.bottom + 10 : Math.max(12, selection.rect.top - rect.height - 10) });
  }, [selection]);
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (ref.current?.contains(document.activeElement)) selection.anchor.focus({ preventScroll: true });
      onClose();
    };
    const moved = (event: Event) => { if (!(event.target instanceof Node) || !ref.current?.contains(event.target)) onClose(); };
    const outside = (event: PointerEvent) => { if (event.target instanceof Node && !ref.current?.contains(event.target) && !selection.anchor.contains(event.target)) onClose(); };
    window.addEventListener('keydown', escape); window.addEventListener('scroll', moved, true); window.addEventListener('resize', moved); document.addEventListener('pointerdown', outside);
    return () => { window.removeEventListener('keydown', escape); window.removeEventListener('scroll', moved, true); window.removeEventListener('resize', moved); document.removeEventListener('pointerdown', outside); };
  }, [onClose, selection.anchor]);
  return createPortal(<div ref={ref} className="passage-preview" role="dialog" aria-label="Passage preview" style={position}
    onPointerEnter={onEnter} onPointerLeave={event => { if (!event.currentTarget.contains(document.activeElement)) onLeave(); }}
    onFocusCapture={onEnter} onBlurCapture={event => { if (!event.currentTarget.contains(event.relatedTarget) && !event.currentTarget.matches(':hover')) onLeave(); }}>
    <header className="passage-header"><span><Highlighter size={15} aria-hidden="true" /> THIS PASSAGE</span><button className="icon-button" onClick={() => {
      selection.anchor.focus({ preventScroll: true });
      onClose();
    }} aria-label="Close passage preview"><X size={18} aria-hidden="true" /></button></header>
    <PassageBody selection={selection} /><footer className="passage-footer"><button className="text-button" onClick={onOpen}>Keep details open</button></footer>
  </div>, document.body);
}

function PassageDialog({ selection, onClose }: { selection: PassageSelection; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useModal(ref);
  return createPortal(<dialog ref={ref} className="passage-dialog" aria-labelledby="passage-review-title" onCancel={onClose} onClick={dismissOnBackdrop(onClose)}>
    <header className="passage-header"><h2 id="passage-review-title"><Highlighter size={16} aria-hidden="true" /> This passage</h2><button className="icon-button" onClick={onClose} aria-label="Close passage details"><X size={20} aria-hidden="true" /></button></header>
    <PassageBody selection={selection} />
  </dialog>, document.body);
}
