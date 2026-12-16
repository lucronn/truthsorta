import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { annotatePassages, imageEvidencePassages, passageLabel, type Passage } from './passageAnnotations';
import type { PassageKey } from './readerLinks';

import { screenshotAttribution } from './claimQuote';
import { claimExplanation, publicExplanation, reportSentences } from './claimResearch';
import { numberedImages } from './reviewImages';
import type { Post, Review } from './types';

type PassageTrigger = {anchor: HTMLElement; passage: Passage; key: PassageKey};
type Preview = PassageTrigger & {rect: DOMRect; openReview: (key: PassageKey) => void};

export const PassageOpener = createContext<((key: PassageKey) => void) | null>(null);
const PreviewContext = createContext<{
  preview: (trigger: PassageTrigger, openReview: Preview['openReview']) => void;
  leave: () => void;
  close: () => void;
} | null>(null);

export function usePassageReview() {
  const hover = useContext(PreviewContext);
  const openReview = useContext(PassageOpener);
  if (!hover || !openReview) throw new Error('A passage needs a review target');
  return {
    preview: (trigger: PassageTrigger) => hover.preview(trigger, openReview),
    leave: hover.leave,
    open: (trigger: PassageTrigger) => {
      hover.close();
      trigger.anchor.focus({preventScroll: true});
      openReview(trigger.key);
    },
  };
}

export function PassageProvider({children}: {children: ReactNode}) {
  const [active, setActive] = useState<Preview | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const cancel = useCallback(() => clearTimeout(timer.current), []);
  const close = useCallback(() => { cancel(); setActive(null); }, [cancel]);
  const leave = useCallback(() => { cancel(); timer.current = setTimeout(close, 220); }, [cancel, close]);
  const preview = useCallback((trigger: PassageTrigger, openReview: Preview['openReview']) => {
    cancel();
    if (document.querySelector('dialog[open]')) return;
    timer.current = setTimeout(() => {
      if (trigger.anchor.isConnected && !document.querySelector('dialog[open]')) {
        setActive({...trigger, openReview, rect: trigger.anchor.getBoundingClientRect()});
      }
    }, 250);
  }, [cancel]);
  useEffect(() => {
    window.addEventListener('hashchange', close);
    return () => { window.removeEventListener('hashchange', close); cancel(); };
  }, [cancel, close]);
  const actions = useMemo(() => ({preview, close, leave}), [preview, close, leave]);
  return <PreviewContext.Provider value={actions}>
    {children}
    {active && <PassagePreview selection={active} close={close} enter={cancel} leave={leave} />}
  </PreviewContext.Provider>;
}

function PassagePreview({selection, close, enter, leave}: {selection: Preview; close: () => void; enter: () => void; leave: () => void}) {
  const ref = useRef<HTMLElement>(null);
  const [position, setPosition] = useState({top: 12, left: 12});
  useLayoutEffect(() => {
    const {height, width} = ref.current!.getBoundingClientRect();
    const anchor = selection.rect;
    setPosition({left: Math.max(12, Math.min(anchor.left, innerWidth - width - 12)),
      top: anchor.bottom + height + 10 < innerHeight - 12 ? anchor.bottom + 10 : Math.max(12, anchor.top - height - 10)});
  }, [selection]);
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (ref.current?.contains(document.activeElement)) selection.anchor.focus({preventScroll: true});
      close();
    };
    const outside = (event: Event) => {
      if (event.target instanceof Node && !ref.current?.contains(event.target) && !selection.anchor.contains(event.target)) close();
    };
    window.addEventListener('keydown', escape);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', outside, true);
    document.addEventListener('pointerdown', outside);
    return () => {
      window.removeEventListener('keydown', escape);
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', outside, true);
      document.removeEventListener('pointerdown', outside);
    };
  }, [selection, close]);
  const claim = selection.passage.claims.find(c => c.risk) ?? selection.passage.claims[0];
  const finding = selection.passage.findings[0]?.finding;
  const reading = finding && !claim?.risk ? publicExplanation(finding.explanation) : claim?.research?.rebuttal?.framing ??
    (claim ? claimExplanation(claim.claim, claim.research, claim.risk) : undefined);
  const firstSentence = reading && reportSentences(reading)[0];
  return createPortal(<aside ref={ref} className="passage-preview" aria-label="Passage preview" style={position}
    onPointerEnter={enter} onPointerLeave={() => { if (!ref.current?.contains(document.activeElement)) leave(); }}
    onFocusCapture={enter} onBlurCapture={event => { if (!event.currentTarget.contains(event.relatedTarget) && !event.currentTarget.matches(':hover')) leave(); }}>
    <strong>{passageLabel(selection.passage)}</strong>
    {firstSentence && <p>{firstSentence}</p>}
    <button type="button" className="review-action" aria-haspopup="dialog" onClick={() => {
      close();
      selection.anchor.focus({preventScroll: true});
      selection.openReview(selection.key);
    }}><span>Review &amp; sources</span></button>
  </aside>, document.body);
}

/** Resolve shared passage links against the saved review, including its original image and speaker. */
export function resolvePassage(key: PassageKey | undefined, item: Post, review?: Review | null) {
  const fact = review?.fact_check;
  if (!key || !fact) return;
  const [source, index, offset] = key.split('-');
  if (source === 'image') {
    const passage = imageEvidencePassages(fact, item.content_text).find(p => p.findings[0]?.index === Number(index));
    if (passage) return {passage, attribution: 'Reviewer description of attached image', description: true};
    return;
  }
  const transcript = source === 'transcript' ? fact.screenshot_transcripts?.[Number(index)] : undefined;
  if (source === 'transcript' && !transcript) return;
  const text = transcript?.text ?? item.content_text;
  const passage = annotatePassages(text, fact, review.harm_composition, transcript)
    .find(p => p.start === Number(transcript ? offset : index) && p.signals.length);
  if (!passage) return;
  const imageNumber = transcript && item.media_attachments.filter(m => m.type === 'image').length > 1
    ? numberedImages(item)[transcript.image_index] : undefined;
  const acct = item.account.acct || item.account.username;
  return {passage, attribution: transcript ? screenshotAttribution(transcript, imageNumber)
    : acct ? `Original wording · @${acct}` : 'Original wording', description: false};
}
