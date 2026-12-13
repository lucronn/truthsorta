import { useId, useRef, useState, type ReactNode } from 'react';
import { ArrowUpRight, Ellipsis, ImageDown, Link2 } from 'lucide-react';
import { safeUrl } from './api';
import { christianJudgment, leadingChristianObservation } from './ChristianAlignment';
import { CommunityHarmRating } from './CommunityHarmRating';
import { Avatar, Media, TextContent, Verified } from './PostContent';
import { PassageOpener } from './PassageReview';
import type { PassageKey } from './readerLinks';
import { shareReceipt } from './receipt';
import { reviewUrl } from './readerLinks';
import { completedReview } from './reviewStatus';
import type { ReviewSection } from './Assessment';
import { scriptureExcerpt } from './scriptureExcerpts';
import { cleanText } from './text';
import { modalTrigger } from './useModal';
import type { Post, Rankings, Review, ReviewEntry } from './types';
import './ranked-card.css';

export { CardScore, type ReviewSection } from './Assessment';

export const stamp = (date: string) => new Date(date).toLocaleDateString(undefined, {
  month: 'short', day: 'numeric', year: 'numeric',
});

export function itemSourceUrl(item: Post) {
  const acct = item.account.acct || item.account.username || 'unknown';
  return safeUrl(item.url) || `https://truthsocial.com/@${encodeURIComponent(acct)}/posts/${encodeURIComponent(item.id)}`;
}

export function CardAuthor({ item, headingLevel = 3, rank, permalink, permalinkLabel }: {
  item: Post; headingLevel?: 2 | 3 | 4; rank?: number; permalink?: string; permalinkLabel?: string;
}) {
  const acct = item.account.acct || item.account.username;
  const displayName = item.account.display_name?.trim();
  const handleIsName = !!acct && (!displayName || displayName.replace(/^@/, '').toLowerCase() === acct.toLowerCase());
  const Heading = headingLevel === 2 ? 'h2' : headingLevel === 4 ? 'h4' : 'h3';
  const date = item.created_at && stamp(item.created_at);
  const timestamp = date && <time dateTime={item.created_at}>{date}</time>;
  const handle = acct && <a href={`https://truthsocial.com/@${encodeURIComponent(acct)}`} target="_blank" rel="noreferrer">@{acct}</a>;
  return <div className="ranked-author">
    <Avatar account={item.account} />
    <div>
      <div>{rank !== undefined && <span className="rank-number" aria-label={`Rank ${rank}`}>#{rank}</span>}
        <Heading>{handleIsName ? handle : displayName || 'Unknown account'}</Heading>{item.account.verified && <Verified />}</div>
      <div className="rank-author-meta">{!handleIsName && handle}
        {timestamp && (permalink ? <a href={permalink} aria-label={permalinkLabel ?? `Open ${permalink.includes('/comment-') ? 'comment review' : 'post'} from ${date}`}>{timestamp}</a> : timestamp)}
      </div>
    </div>
  </div>;
}

export function CardOriginal({ item, entry, kind, onPassage }: {
  item: Post; entry?: ReviewEntry; kind: 'post' | 'comment'; onPassage: (key: PassageKey) => void;
}) {
  const hasText = !!cleanText(item.content_text).trim();
  if (!hasText && !item.media_attachments?.some(attachment => safeUrl(attachment.url) || safeUrl(attachment.preview_url))
      && !entry?.result?.fact_check?.screenshot_transcripts?.length) {
    return <p className="rank-attachment-note">Original unavailable.</p>;
  }
  return <PassageOpener.Provider value={onPassage}>
    {hasText && <div className="rank-comment-copy" role="group" aria-label={`Original ${kind}`} data-testid="card-original">
      <TextContent text={item.content_text} entry={entry} hideAnnotationNotes />
    </div>}
    <Media post={item} entry={entry} hideAnnotationNotes />
  </PassageOpener.Provider>;
}

function CardTeaching({ review }: { review: Review }) {
  const assessment = review.christlike;
  if (!assessment || assessment.verdict === 'unclear') return null;
  const {verdict} = assessment;
  const matching = assessment.signals.filter(signal =>
    verdict === 'mixed' || signal.direction === (verdict === 'aligns' ? 'supports' : 'clashes'));
  const quotable = matching.filter(signal => scriptureExcerpt(signal.scripture.reference));
  const observation = leadingChristianObservation(quotable);
  const verse = observation && scriptureExcerpt(observation.scripture.reference);
  const judgement = christianJudgment(verdict, review.content_harm?.level ?? review.fact_check?.content_harm.level);
  if (!verse || !judgement) return null;
  return <section className="rank-teaching" aria-label="Christian teaching" data-testid="ranked-teaching">
    <h4>White Jesus says</h4>
    <p className="rank-scripture-row"><q cite={verse.url}>{verse.quote}</q>{' '}
      <a href={verse.url} title="World English Bible Classic" target="_blank" rel="noreferrer">{verse.label}</a>
    </p>
    <p>Judgement: {judgement.label[0] + judgement.label.slice(1).toLowerCase()}</p>
  </section>;
}

type CardActionProps = {
  item: Post; review?: Review | null; kind: 'post' | 'comment'; parent?: Post | null; rank?: number; ranking?: keyof Rankings['methodology'];
  factualityPoints?: number;
};

export function CardReview({ entry, onOpen, children, ...card }: Omit<CardActionProps, 'review'> & {
  entry?: ReviewEntry; onOpen: (section: ReviewSection) => void; children?: ReactNode;
}) {
  const [linksOpen, setLinksOpen] = useState(false);
  const linksID = useId();
  const linksButton = useRef<HTMLButtonElement>(null);
  const review = entry?.result;
  const href = card.kind === 'post' ? reviewUrl(card.item.id) : card.parent ? reviewUrl(card.parent.id, card.item.id) : undefined;
  const originalLabel = card.kind === 'post' ? 'Original post' : 'Original reply';
  return <footer className="rank-comment-review" aria-label={review ? 'TruthSorta review notes' : 'Card actions'}>
    <div className="rank-card-footer" onKeyDown={event => {
      if (event.key === 'Escape' && linksOpen) {
        setLinksOpen(false);
        linksButton.current?.focus();
      }
    }}>
      {review && <button type="button" className="text-button card-review-action" aria-haspopup="dialog" onClick={modalTrigger(() => onOpen('overview'))}>Review &amp; sources</button>}
      <CardShareImage {...card} review={review} />
      {children}
      <button ref={linksButton} type="button" className="icon-button card-more-actions" aria-label="More actions" title="More actions"
        aria-expanded={linksOpen} aria-controls={linksOpen ? linksID : undefined} onClick={() => setLinksOpen(open => !open)}>
        <Ellipsis size={19} aria-hidden="true" />
      </button>
      {linksOpen && <div id={linksID} className="card-secondary-links">
        {href && <CopyReviewLink href={href} />}
        <a href={itemSourceUrl(card.item)} target="_blank" rel="noreferrer" aria-label={originalLabel + ' on Truth Social'}>
          {originalLabel}<ArrowUpRight size={14} aria-hidden="true" />
        </a>
      </div>}
    </div>
    {review && <CardTeaching review={review} />}
    {completedReview(review) && <CommunityHarmRating key={card.item.id} itemID={card.item.id} />}
  </footer>;
}

function CopyReviewLink({href}: {href: string}) {
  const [status, setStatus] = useState<'idle' | 'copied' | 'manual'>('idle');
  const manualInput = useRef<HTMLInputElement>(null);
  async function copy() {
    try {
      await navigator.clipboard.writeText(href);
      setStatus('copied');
    } catch {
      setStatus('manual');
      manualInput.current?.focus();
    }
  }
  return <>
    <button className="text-button" type="button" onClick={copy} aria-label={status === 'copied' ? 'Link copied. Copy review link again' : undefined}>
      <Link2 size={15} aria-hidden="true" /><span aria-live="polite">{status === 'copied' ? 'Link copied' : 'Copy review link'}</span>
    </button>
    {status === 'manual' && <label className="manual-review-link">Review link
      <input ref={manualInput} readOnly value={href} autoFocus onFocus={event => event.currentTarget.select()} />
    </label>}
  </>;
}

function CardShareImage({ item, review, kind, parent, rank, ranking, factualityPoints }: CardActionProps) {
  const [sharing, setSharing] = useState(false);
  const [failed, setFailed] = useState(false);
  const inFlight = useRef(false);
  async function share() {
    if (inFlight.current) return;
    inFlight.current = true;
    setSharing(true);
    setFailed(false);
    try {
      await shareReceipt(item, review, itemSourceUrl(item), {kind, parent, rank, ranking, factualityPoints});
    } catch {
      setFailed(true);
    } finally {
      inFlight.current = false;
      setSharing(false);
    }
  }
  return <>
    <button type="button" className="text-button receipt-action" onClick={share} disabled={sharing}
      aria-label={sharing ? 'Making image…' : 'Share as image'} title="Share as image">
      <ImageDown aria-hidden="true" size={15} />{sharing ? 'Making image…' : <span>Share as image</span>}
    </button>
    {failed && <p className="receipt-error" role="status">The image couldn’t be created. Try again.</p>}
  </>;
}
