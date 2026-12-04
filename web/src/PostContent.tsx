import { useMemo, useState, type CSSProperties, type MouseEvent, type PointerEvent } from 'react';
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
export function TextContent({ text: original, entry, author, hideAnnotationNotes = false, screenshot, asQuote }: {
  text: string; entry?: ReviewEntry; author?: string; hideAnnotationNotes?: boolean; screenshot?: ScreenshotTranscript; asQuote?: boolean;
}) {
  const text = cleanText(original);
  const fact = entry?.result?.fact_check;
  const contributions = entry?.result?.harm_composition?.contributions;
  const passages = useMemo(() => annotatePassages(text, fact, contributions, screenshot), [text, fact, contributions, screenshot]);
  const highlighted = passages.filter(p => p.signals.length);
  const Original = asQuote ? 'blockquote' : 'div';
  return <div className="post-copy"><Original className="original-text">{passages.map(passage =>
    <PassageText key={passage.start} passage={passage} text={passage.text} fact={fact} author={author}
      attribution={screenshot && screenshotAttribution(screenshot)} />)}</Original>
    {!hideAnnotationNotes && <>
      <AnnotationKey passages={highlighted} />
      {!screenshot && entry?.result?.highlight_recheck_required && !highlighted.length &&
        <p className="small-note">The saved finding needs a source recheck to locate its evidence.</p>}
    </>}
  </div>;
}

export function AnnotationKey({ passages }: { passages: Passage[] }) {
  if (!passages.length) return null;
  return <details className="annotation-key"><summary><Highlighter aria-hidden="true" size={12} />{passages.length} highlighted {passages.length === 1 ? 'passage' : 'passages'} · Color key</summary><div className="annotation-key-colors">{(Object.keys(highlightKinds) as HighlightKind[]).filter(kind => passages.some(p => p.signals.some(s => s.kind === kind))).map(kind => <span key={kind} className={`kind-${kind}`}><i style={{ background: `rgb(${highlightKinds[kind].rgb})` }} />{highlightKinds[kind].label}</span>)}</div><div className="annotation-scale"><span>Lowest</span>{Object.entries(severityPalette).map(([level, color]) =>
    <i key={level} aria-hidden="true" style={{backgroundColor: `rgb(${color.rgb})`}} />
  )}<span>Extreme</span></div><p>The short bar marks the kind of finding. Underlines grow stronger with severity, from yellow at the lowest level to red for high risk and orange for extreme risk. A dashed underline marks a possible finding or an open factual question. Open a highlight to see every category that applies.</p></details>;
}

export function ImageEvidence({ entry, caption = '' }: { entry?: ReviewEntry; caption?: string }) {
  const fact = entry?.result?.fact_check;
  const passages = imageEvidencePassages(fact, caption);
  if (!passages.length) return null;
  return <div className="post-copy rank-attachment-note">
    <span className="rank-label">Image evidence · reviewer description</span>
    {passages.map(passage => <div key={passage.findings[0].index}><PassageText passage={passage} text={passage.text}
      fact={fact} attribution="Reviewer description of attached image" /></div>)}
    <AnnotationKey passages={passages} />
  </div>;
}

function PassageText({ passage, text, fact, author, attribution }: {
  passage: Passage; text: string; fact?: FactReview | null; author?: string; attribution?: string;
}) {
  const actions = usePassageReview();
  const marked = !!fact && !!passage.signals.length;
  const primary = primaryPassageSignal(passage.signals);
  const style = primary ? {
    '--passage-kind': `rgb(${highlightKinds[primary.kind].rgb})`,
    '--passage-severity': passageColor(primary),
    '--passage-weight': `${1 + primary.intensity}px`,
  } as CSSProperties : undefined;
  const uncertain = passage.signals.every(s => s.uncertain);
  const selection = (anchor: HTMLElement) => ({ passage, fact: fact!, author, attribution, anchor });
  const hover = {
    onPointerEnter(event: PointerEvent<HTMLElement>) {
      if (event.pointerType !== 'mouse' || event.buttons) return;
      actions.preview(selection(event.currentTarget));
    },
    onPointerLeave: actions.leave,
    onPointerDown: actions.leave,
  };
  const reviewControl = {
    'aria-haspopup': 'dialog' as const,
    onClick(event: MouseEvent<HTMLElement>) {
      const selected = window.getSelection();
      if (event.detail && selected && !selected.isCollapsed && selected.containsNode(event.currentTarget, true)) return;
      actions.open(selection(event.currentTarget));
    },
  };
  const content = (attribution ? [text] : text.split(/(https?:\/\/[^\s]+)/)).map((part, i) => {
    if (!attribution && part.startsWith('http') && safeUrl(part)) return <span key={i}><a href={safeUrl(part)} target="_blank" rel="noreferrer" className={marked ? 'highlighted-link' : undefined}>{part}</a>{marked && <button type="button" {...reviewControl} {...hover} className="passage-link-control" aria-label={`Review passage containing ${part}: ${passageLabel(passage)}`}><Highlighter size={13} aria-hidden="true" /></button>}</span>;
    if (!marked || !part.trim()) return part;
    // Inline text wraps and remains selectable in WebKit across annotated and unmarked words.
    return <span key={i} className={`passage-highlight${uncertain ? ' uncertain-passage' : ''}`} data-testid="passage-highlight" data-kinds={passage.signals.map(s => s.kind).join(' ')}>
      <span role="button" tabIndex={0} {...reviewControl} {...hover} className="passage-text-control"
        aria-label={`${part.trim()} — review passage: ${passageLabel(passage)}`}
        onKeyDown={event => {
          if (event.key !== 'Enter' && event.key !== ' ') return;
          event.preventDefault();
          if (!event.repeat) actions.open(selection(event.currentTarget));
        }}>{part}</span>
    </span>;
  });
  if (!marked) return <>{content}</>;
  return <span className={`passage-pill${uncertain ? ' uncertain-passage' : ''}`} data-testid="passage-pill" style={style}>{content}</span>;
}
export function Media({ post, entry, hideHighlights = false, hideAnnotationNotes = false }: {
  post: Post; entry?: ReviewEntry; hideHighlights?: boolean; hideAnnotationNotes?: boolean;
}) {
  const media = (post.media_attachments || []).flatMap(attachment => {
    const url = safeUrl(attachment.url);
    const preview = safeUrl(attachment.preview_url);
    const href = url || preview;
    return href ? [{attachment, url, preview, href}] : [];
  });
  const transcripts = entry?.result?.fact_check?.screenshot_transcripts || [];
  return <>
    {media.length > 0 && <div className={`media-grid media-count-${media.length}`}>{media.map(({attachment, url, preview, href}, index) => {
      const key = attachment.id || index;
      if (url && (attachment.type === 'video' || attachment.type === 'gifv')) {
        return <video key={key} controls playsInline preload="none" poster={preview} src={url} aria-label={attachment.description || 'Post video'} />;
      }
      if (attachment.type === 'image' || !url && preview) {
        return <a key={key} href={href} target="_blank" rel="noreferrer" aria-label="Open full-size image">
          <img src={preview || href} alt={attachment.description || 'Image attached to the post'} loading="lazy" referrerPolicy="no-referrer" />
        </a>;
      }
      return <a className="media-link" href={href} key={key} target="_blank" rel="noreferrer">View attachment <ArrowUpRight aria-hidden="true" size={16} /></a>;
    })}</div>}
    {transcripts.map((transcript, index) => <section className="screenshot-transcript" key={`${transcript.image_index}-${index}`} aria-label={screenshotAttribution(transcript)}>
      <header><strong>{screenshotAttribution(transcript)}</strong>{transcript.uncertain && <span>Some text is uncertain</span>}</header>
      <TextContent text={transcript.text} entry={hideHighlights ? undefined : entry} screenshot={transcript} hideAnnotationNotes={hideAnnotationNotes} />
    </section>)}
  </>;
}
