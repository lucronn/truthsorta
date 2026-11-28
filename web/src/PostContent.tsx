import { useMemo, useState, type CSSProperties } from 'react';
import { ArrowUpRight, Highlighter } from 'lucide-react';
import { safeUrl } from './api';
import { annotatePassages, highlightKinds, passageColor, passageLabel, primaryPassageSignal, type HighlightKind, type Passage } from './passageAnnotations';
import { usePassageReview } from './PassageReview';
import type { Account, FactReview, Post, ReviewEntry } from './types';

export function Avatar({ account, size = '' }: { account: Account; size?: string }) {
  const [failed, setFailed] = useState(false);
  const url = safeUrl(account.avatar);
  const name = account.display_name || account.acct || 'Reader';
  return <span className={`avatar ${size}`} aria-label={name}>{url && !failed ? <img src={url} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} /> : <span>{name.split(/[\s._]/).map(s => s[0]).filter(Boolean).slice(0, 2).join('').toUpperCase()}</span>}</span>;
}
export function Verified() { return <img className="verified" src="/brand/verified.svg" alt="Verified account" />; }
export function TextContent({ text, entry, author, hideColorKey = false }: {
  text: string; entry?: ReviewEntry; author?: string; hideColorKey?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const fact = entry?.result?.fact_check;
  const contributions = entry?.result?.harm_composition?.contributions;
  const passages = useMemo(() => annotatePassages(text, fact, contributions), [text, fact, contributions]);
  const highlighted = passages.filter(p => p.signals.length);
  const shortened = !expanded && text.length > 650;
  let end = shortened ? 650 : text.length;
  // Avoid turning a truncated URL into a different destination.
  for (const url of text.matchAll(/https?:\/\/[^\s]+/g)) if (url.index! < end && url.index! + url[0].length > end) end = url.index! + url[0].length;
  return <div className="post-copy"><div className="original-text">{passages.filter(p => p.start < end).map(p => <PassageText key={p.start} passage={p} text={text.slice(p.start, Math.min(p.end, end))} fact={fact} author={author} />)}{end < text.length ? '…' : ''}</div>{shortened && <button className="text-button" onClick={() => setExpanded(true)}>Read more</button>}
    {!hideColorKey && !!highlighted.length && <details className="annotation-key"><summary><Highlighter size={12} />{highlighted.length} highlighted {highlighted.length === 1 ? 'passage' : 'passages'} · Color key</summary><div className="annotation-key-colors">{(Object.keys(highlightKinds) as HighlightKind[]).filter(kind => highlighted.some(p => p.signals.some(s => s.kind === kind))).map(kind => <span key={kind} className={`kind-${kind}`}><i style={{ background: `rgb(${highlightKinds[kind].rgb})` }} />{highlightKinds[kind].label}</span>)}</div><div className="annotation-scale"><span>Lower</span>{[.22, .45, .95].map(intensity =>
      <i key={intensity} aria-hidden="true" style={{backgroundColor: passageColor({kind: 'hate', intensity, uncertain: false})}} />
    )}<span>Higher intensity</span></div><p>Stronger fills show higher content harm or more factuality points. Open a highlight to see every category that applies. Dashed outlines mark possible harm or unresolved claims.</p></details>}
  </div>;
}

function PassageText({ passage, text, fact, author }: { passage: Passage; text: string; fact?: FactReview | null; author?: string }) {
  const actions = usePassageReview();
  const marked = !!fact && !!passage.signals.length;
  const primary = primaryPassageSignal(passage.signals);
  const style: CSSProperties | undefined = marked && primary ? {
    backgroundColor: passageColor(primary),
    borderColor: `rgb(${highlightKinds[primary.kind].rgb})`,
  } : undefined;
  const uncertain = passage.signals.every(s => s.uncertain);
  const label = `Review passage: ${passageLabel(passage)}. ${passage.text.slice(0, 100)}`;
  const selection = (anchor: HTMLElement) => ({ passage, fact: fact!, author, anchor });
  const content = text.split(/(https?:\/\/[^\s]+)/).map((part, i) => {
    if (part.startsWith('http') && safeUrl(part)) return <span key={i}><a href={safeUrl(part)} target="_blank" rel="noreferrer" className={marked ? 'highlighted-link' : undefined}>{part}</a>{marked && <button className="passage-link-control" aria-label={label} aria-haspopup="dialog" onClick={event => actions.open(selection(event.currentTarget))}><Highlighter size={13} /></button>}</span>;
    if (!marked || !part.trim()) return part;
    return <span key={i} role="button" tabIndex={0} aria-label={label} aria-haspopup="dialog" className={`passage-highlight${uncertain ? ' uncertain-passage' : ''}`} data-testid="passage-highlight" data-kinds={passage.signals.map(s => s.kind).join(' ')}
      onClick={event => { if (!window.getSelection()?.toString()) actions.open(selection(event.currentTarget)); }}
      onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); actions.open(selection(event.currentTarget)); } }}>{part}</span>;
  });
  if (!marked) return <>{content}</>;
  const control = (element: HTMLElement) => element.querySelector<HTMLElement>('[role="button"],.passage-link-control')!;
  return <span className={`passage-pill${uncertain ? ' uncertain-passage' : ''}`} data-testid="passage-pill" style={style}
    onPointerEnter={event => { if (event.pointerType === 'mouse') actions.preview(selection(control(event.currentTarget))); }} onPointerLeave={actions.leave}
    onClick={event => { if (event.target === event.currentTarget && !window.getSelection()?.toString()) actions.open(selection(control(event.currentTarget))); }}>{content}</span>;
}
export function Media({ post }: { post: Post }) {
  const media = (post.media_attachments || []).filter(m => safeUrl(m.url || m.preview_url)).slice(0, 4);
  if (!media.length) return null;
  return <div className={`media-grid media-count-${media.length}`}>{media.map((m, i) => {
    const src = safeUrl(m.url || m.preview_url);
    return m.type === 'video' || m.type === 'gifv' ? <video key={m.id || i} controls playsInline preload="none" poster={safeUrl(m.preview_url)} src={src} aria-label={m.description || 'Post video'} /> : m.type === 'image' ? <a key={m.id || i} href={src} target="_blank" rel="noreferrer" aria-label="Open full-size image"><img src={safeUrl(m.preview_url) || src} alt={m.description || 'Image attached to the post'} loading="lazy" referrerPolicy="no-referrer" /></a> : <a className="media-link" href={src} key={m.id || i} target="_blank" rel="noreferrer">View attachment <ArrowUpRight size={16} /></a>;
  })}</div>;
}
