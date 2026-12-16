import { useMemo, useState, type CSSProperties, type MouseEvent, type PointerEvent } from 'react';
import { ArrowUpRight, Highlighter } from 'lucide-react';
import { screenshotAttribution } from './claimQuote';
import { safeUrl } from './api';
import { annotatePassages, highlightKinds, imageEvidencePassages, passageColor, passageLabel, primaryPassageSignal, type HighlightKind, type Passage } from './passageAnnotations';
import { usePassageReview } from './PassageReview';
import { showImageTranscripts } from './readerFeatures';
import type { PassageKey } from './readerLinks';
import { numberedImages } from './reviewImages';
import { cleanText } from './text';
import { severityInk, severityPalette } from './severity';
import type { Account, FactReview, Level, Post, ReviewEntry, ScreenshotTranscript } from './types';

export function Avatar({ account, size = '' }: { account: Account; size?: string }) {
  const [failed, setFailed] = useState(false);
  const url = safeUrl(account.avatar);
  const name = account.display_name?.trim() || account.acct || account.username || 'Reader';
  const words = name.match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}'’-]*/gu);
  const initials = words?.slice(0, 2).map(word => [...word][0]).join('').toUpperCase();
  return <span className={`avatar ${size}`} aria-hidden="true">{url && !failed ? <img src={url} alt="" width={44} height={44} loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} /> : <span>{initials || '?'}</span>}</span>;
}
export function Verified() { return <img className="verified" width={15} height={15} src="/brand/verified.svg" alt="Verified account" />; }
export function TextContent({ text: original, entry, hideAnnotationNotes = false, screenshot, imageNumber, asQuote }: {
  text: string; entry?: ReviewEntry; hideAnnotationNotes?: boolean; screenshot?: ScreenshotTranscript; imageNumber?: number; asQuote?: boolean;
}) {
  const text = cleanText(original);
  const fact = entry?.result?.fact_check;
  const contributions = entry?.result?.harm_composition?.contributions;
  const passages = useMemo(() => annotatePassages(text, fact, contributions, screenshot), [text, fact, contributions, screenshot]);
  const highlighted = passages.filter(p => p.signals.length);
  const Original = asQuote ? 'blockquote' : 'div';
  return <div className="post-copy"><Original className="original-text">{passages.map(passage =>
    <PassageText key={passage.start} passage={passage} text={passage.text} fact={fact}
      location={screenshot ? `transcript-${fact?.screenshot_transcripts?.indexOf(screenshot) ?? -1}-${passage.start}` : `text-${passage.start}`}
      attribution={screenshot && screenshotAttribution(screenshot, imageNumber)} />)}</Original>
    {!hideAnnotationNotes && <>
      <AnnotationKey passages={highlighted} />
      {!screenshot && entry?.result?.highlight_recheck_required && !highlighted.length &&
        <p className="small-note">The saved finding needs a source recheck to locate its evidence.</p>}
    </>}
  </div>;
}

export function AnnotationKey({ passages }: { passages: Passage[] }) {
  if (!passages.length) return null;
  return <details className="annotation-key"><summary><Highlighter aria-hidden="true" size={12} />{passages.length} highlighted {passages.length === 1 ? 'passage' : 'passages'} · Color key</summary><div className="annotation-key-colors">{(Object.keys(highlightKinds) as HighlightKind[]).filter(kind => passages.some(p => p.signals.some(s => s.kind === kind))).map(kind => <span key={kind} className={`kind-${kind}`}><i aria-hidden="true" />{highlightKinds[kind].label}</span>)}</div><div className="annotation-scale"><span>Lowest</span>{(Object.keys(severityPalette) as Level[]).map(level =>
    <i key={level} aria-hidden="true" style={{backgroundColor: severityInk(level)}} />
  )}<span>Extreme</span></div><p>The short bar marks the kind of finding. Underlines grow stronger with severity, from yellow at the lowest level to red for high risk and orange for extreme risk. A dashed underline marks a possible finding or an open factual question. Open a highlight to see every category that applies.</p></details>;
}

export function ImageEvidence({ entry, caption = '' }: { entry?: ReviewEntry; caption?: string }) {
  const fact = entry?.result?.fact_check;
  const passages = imageEvidencePassages(fact, caption);
  if (!passages.length) return null;
  return <div className="post-copy rank-attachment-note">
    <span className="rank-label">Image evidence · reviewer description</span>
    {passages.map(passage => <div key={passage.findings[0].index}><PassageText passage={passage} text={passage.text} location={`image-${passage.findings[0].index}`}
      fact={fact} attribution="Reviewer description of attached image" /></div>)}
    <AnnotationKey passages={passages} />
  </div>;
}

function PassageText({ passage, text, fact, location, attribution }: {
  passage: Passage; text: string; fact?: FactReview | null; location: PassageKey; attribution?: string;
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
  const selection = (anchor: HTMLElement) => ({passage, key: location, anchor});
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
export function Media({ post, entry, hideAnnotationNotes = false }: {
  post: Post; entry?: ReviewEntry; hideAnnotationNotes?: boolean;
}) {
  const transcripts = showImageTranscripts ? entry?.result?.fact_check?.screenshot_transcripts ?? [] : [];
  const [failedImages, setFailedImages] = useState<ReadonlySet<string>>(() => new Set());
  const positions = transcripts.length ? numberedImages(post) : [];
  const attachments = post.media_attachments || [];
  const count = attachments.filter(media => media.type === 'image').length;
  function transcriptGroup(blocks: ScreenshotTranscript[], number: number, description?: string, missing = false) {
    if (!blocks.length) return null;
    return <details className="image-transcripts" open={missing || undefined}>
      <summary>Image {number} transcript{missing && ' · Original unavailable'}</summary>
      {description && <p className="attachment-description">{description}</p>}
      {blocks.map((transcript, i) => <section className="screenshot-transcript" key={i} aria-label={screenshotAttribution(transcript)}>
        <header><strong>{transcript.speaker || 'Speaker not visible'}</strong>{transcript.uncertain && <span>Some text is uncertain</span>}</header>
        <TextContent text={transcript.text} entry={entry} screenshot={transcript}
          imageNumber={count > 1 ? number : undefined} hideAnnotationNotes={hideAnnotationNotes} asQuote />
      </section>)}
    </details>;
  }
  let imageNumber = 0;
  return <>
    {attachments.length > 0 && <div className={`media-grid media-count-${attachments.length}`}>{attachments.map((attachment, index) => {
      const url = safeUrl(attachment.url);
      const preview = safeUrl(attachment.preview_url);
      const href = url || preview;
      const key = attachment.id || index;
      if (attachment.type === 'image') {
        const number = ++imageNumber;
        const blocks = transcripts.filter(segment => positions[segment.image_index] === number);
        const description = attachment.description?.trim();
        const src = [preview, url].find(candidate => candidate && !failedImages.has(candidate));
        return <figure key={key} className="image-attachment" aria-label={`Image ${number}`}>
          {href && <a href={href} target="_blank" rel="noreferrer" aria-label={`Open full-size image ${number}${description ? ' · ' + description : ''}`}>
            {src ? <img src={src} alt={description || (blocks.length ? 'Image with transcribed text below' : `Image ${number} of ${count}`)}
              loading="lazy" referrerPolicy="no-referrer" onError={() => setFailedImages(previous => new Set(previous).add(src))} /> : 'Open original image'}
          </a>}
          {blocks.length ? <figcaption>{transcriptGroup(blocks, number, description, !src)}</figcaption>
            : !href ? <figcaption>Image {number} unavailable</figcaption> : null}
        </figure>;
      }
      if (!href) return null;
      if (url && (attachment.type === 'video' || attachment.type === 'gifv')) {
        return <video key={key} controls playsInline preload="none" poster={preview} src={url} aria-label={attachment.description || 'Post video'} />;
      }
      if (!url && preview) {
        return <a key={key} href={href} target="_blank" rel="noreferrer" aria-label={`Open attachment preview ${index + 1}`}>
          <img src={preview} alt={attachment.description || `Attachment preview ${index + 1}`} loading="lazy" referrerPolicy="no-referrer" />
        </a>;
      }
      return <a className="media-link" href={href} key={key} target="_blank" rel="noreferrer">View attachment <ArrowUpRight aria-hidden="true" size={16} /></a>;
    })}</div>}
    {[...new Set(transcripts.filter(block => !positions[block.image_index]).map(block => block.image_index))].map(index =>
      <div key={index}>{transcriptGroup(transcripts.filter(block => block.image_index === index), index + 1, undefined, true)}</div>)}
  </>;
}
