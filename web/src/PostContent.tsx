import { useId, useMemo, useState, type CSSProperties, type MouseEvent, type PointerEvent } from 'react';
import { ArrowUpRight, Highlighter } from 'lucide-react';
import { screenshotAttribution } from './claimQuote';
import { safeUrl } from './api';
import { annotatePassages, highlightKinds, imageEvidencePassages, passageColor, passageLabel, primaryPassageSignal, type HighlightKind, type Passage } from './passageAnnotations';
import { usePassageReview } from './PassageReview';
import { cleanText } from './text';
import { severityPalette } from './severity';
import type { Account, FactReview, Post, ReviewEntry, ScreenshotTranscript } from './types';

export function Avatar({ account, size = '' }: { account: Account; size?: string }) {
  const [failed, setFailed] = useState(false);
  const url = safeUrl(account.avatar);
  const name = account.display_name || account.acct || 'Reader';
  return <span className={`avatar ${size}`} aria-hidden="true">{url && !failed ? <img src={url} alt="" width={44} height={44} loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} /> : <span>{name.split(/[\s._]/).map(s => s[0]).filter(Boolean).slice(0, 2).join('').toUpperCase()}</span>}</span>;
}
export function Verified() { return <img className="verified" width={15} height={15} src="/brand/verified.svg" alt="Verified account" />; }
export function TextContent({ text: original, entry, author, hideColorKey = false, screenshot }: {
  text: string; entry?: ReviewEntry; author?: string; hideColorKey?: boolean; screenshot?: ScreenshotTranscript;
}) {
  const text = cleanText(original);
  const fact = entry?.result?.fact_check;
  const contributions = entry?.result?.harm_composition?.contributions;
  const passages = useMemo(() => annotatePassages(text, fact, contributions, screenshot), [text, fact, contributions, screenshot]);
  const highlighted = passages.filter(p => p.signals.length);
  return <div className="post-copy"><div className="original-text">{passages.map(passage =>
    <PassageText key={passage.start} passage={passage} text={passage.text} fact={fact} author={author}
      attribution={screenshot && screenshotAttribution(screenshot)} />)}</div>
    {!hideColorKey && <AnnotationKey passages={highlighted} />}
    {!screenshot && entry?.result?.highlight_recheck_required && !highlighted.length &&
      <p className="small-note">The saved finding needs a source recheck to locate its evidence.</p>}
  </div>;
}

export function AnnotationKey({ passages }: { passages: Passage[] }) {
  if (!passages.length) return null;
  return <details className="annotation-key"><summary><Highlighter aria-hidden="true" size={12} />{passages.length} highlighted {passages.length === 1 ? 'passage' : 'passages'} · Color key</summary><div className="annotation-key-colors">{(Object.keys(highlightKinds) as HighlightKind[]).filter(kind => passages.some(p => p.signals.some(s => s.kind === kind))).map(kind => <span key={kind} className={`kind-${kind}`}><i style={{ background: `rgb(${highlightKinds[kind].rgb})` }} />{highlightKinds[kind].label}</span>)}</div><div className="annotation-scale"><span>Lowest</span>{Object.entries(severityPalette).map(([level, color]) =>
    <i key={level} aria-hidden="true" style={{backgroundColor: `rgb(${color.rgb})`}} />
  )}<span>Extreme</span></div><p>Outlines identify the kind of finding. Fill color runs from yellow for the lowest risk to red for high risk and orange for extreme risk. Open a highlight to see every category that applies. Dashed outlines mark possible harm or unresolved claims.</p></details>;
}

export function ImageEvidence({ entry, compact = false, caption = '' }: { entry?: ReviewEntry; compact?: boolean; caption?: string }) {
  const fact = entry?.result?.fact_check;
  const passages = imageEvidencePassages(fact, caption);
  if (!passages.length) return null;
  const visible = compact ? [passages.find(p => p.findings[0].finding.status === 'identified') || passages[0]] : passages;
  return <div className="post-copy rank-attachment-note">
    <span className="rank-label">Image evidence · reviewer description</span>
    {visible.map(passage => <div key={passage.findings[0].index}><PassageText passage={passage} text={passage.text}
      fact={fact} attribution="Reviewer description of attached image" /></div>)}
    {!compact && <AnnotationKey passages={passages} />}
  </div>;
}

function PassageText({ passage, text, fact, author, attribution }: {
  passage: Passage; text: string; fact?: FactReview | null; author?: string; attribution?: string;
}) {
  const actions = usePassageReview();
  const controlId = useId();
  const marked = !!fact && !!passage.signals.length;
  const primary = primaryPassageSignal(passage.signals);
  const style: CSSProperties | undefined = marked && primary ? {
    backgroundColor: passageColor(primary),
    borderColor: `rgb(${highlightKinds[primary.kind].rgb})`,
  } : undefined;
  const uncertain = passage.signals.every(s => s.uncertain);
  const selection = (anchor: HTMLElement) => ({ passage, fact: fact!, author, attribution, anchor });
  const hover = {
    onPointerEnter(event: PointerEvent<HTMLElement>) {
      if (event.pointerType !== 'mouse' || event.buttons) return;
      const element = event.currentTarget;
      const trigger = element instanceof HTMLButtonElement ? element : element.querySelector('button');
      if (trigger) actions.preview(selection(trigger));
    },
    onPointerLeave: actions.leave,
    onPointerDown: actions.leave,
  };
  const reviewControl = {
    type: 'button' as const,
    'aria-haspopup': 'dialog' as const,
    onClick(event: MouseEvent<HTMLButtonElement>) {
      actions.open(selection(event.currentTarget));
    },
  };
  const content = (attribution ? [text] : text.split(/(https?:\/\/[^\s]+)/)).map((part, i) => {
    if (!attribution && part.startsWith('http') && safeUrl(part)) return <span key={i}><a href={safeUrl(part)} target="_blank" rel="noreferrer" className={marked ? 'highlighted-link' : undefined}>{part}</a>{marked && <button {...reviewControl} {...hover} className="passage-link-control" aria-label={`Review passage containing ${part}: ${passageLabel(passage)}`}><Highlighter size={13} aria-hidden="true" /></button>}</span>;
    if (!marked || !part.trim()) return part;
    const id = `${controlId}-${i}`;
    // WebKit prevents copying words inside a button. Its label keeps the original text selectable.
    return <span key={i} {...hover} className={`passage-highlight${uncertain ? ' uncertain-passage' : ''}`} data-testid="passage-highlight" data-kinds={passage.signals.map(s => s.kind).join(' ')}>
      <button {...reviewControl} id={id} className="passage-text-control" aria-label={`${part.trim()} — review passage: ${passageLabel(passage)}`} />
      <label htmlFor={id} aria-hidden="true" onClick={event => {
        const selected = window.getSelection();
        if (selected && !selected.isCollapsed && selected.containsNode(event.currentTarget, true)) event.preventDefault();
      }}>{part}</label>
    </span>;
  });
  if (!marked) return <>{content}</>;
  return <span className={`passage-pill${uncertain ? ' uncertain-passage' : ''}`} data-testid="passage-pill" style={style}>{content}</span>;
}
export function Media({ post, entry, hideHighlights = false, hideImageEvidence = false }: { post: Post; entry?: ReviewEntry; hideHighlights?: boolean; hideImageEvidence?: boolean }) {
  const media = (post.media_attachments || []).filter(m => safeUrl(m.url || m.preview_url)).slice(0, 4);
  if (!media.length) return null;
  const transcripts = entry?.result?.fact_check?.screenshot_transcripts || [];
  return <>
    <div className={`media-grid media-count-${media.length}`}>{media.map((m, i) => {
    const src = safeUrl(m.url || m.preview_url);
    return m.type === 'video' || m.type === 'gifv' ? <video key={m.id || i} controls playsInline preload="none" poster={safeUrl(m.preview_url)} src={src} aria-label={m.description || 'Post video'} /> : m.type === 'image' ? <a key={m.id || i} href={src} target="_blank" rel="noreferrer" aria-label="Open full-size image"><img src={safeUrl(m.preview_url) || src} alt={m.description || 'Image attached to the post'} loading="lazy" referrerPolicy="no-referrer" /></a> : <a className="media-link" href={src} key={m.id || i} target="_blank" rel="noreferrer">View attachment <ArrowUpRight aria-hidden="true" size={16} /></a>;
    })}</div>
    {!hideHighlights && !hideImageEvidence && <ImageEvidence entry={entry} caption={post.content_text} />}
    {transcripts.map((transcript, index) => <section className="screenshot-transcript" key={`${transcript.image_index}-${index}`} aria-label={screenshotAttribution(transcript)}>
      <header><strong>{screenshotAttribution(transcript)}</strong>{transcript.uncertain && <span>Some text is uncertain</span>}</header>
      <TextContent text={transcript.text} entry={hideHighlights ? undefined : entry} screenshot={transcript} />
    </section>)}
  </>;
}
