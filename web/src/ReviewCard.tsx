import { useRef, useState, type ReactNode } from 'react';
import { ArrowUpRight, ImageDown } from 'lucide-react';
import { CardFacts } from './Assessment';
import { safeUrl } from './api';
import { christianJudgment, leadingChristianObservation } from './ChristianAlignment';
import { Avatar, Media, TextContent, Verified } from './PostContent';
import { shareReceipt } from './receipt';
import { scriptureExcerpt } from './scriptureExcerpts';
import { cleanText } from './text';
import { modalTrigger } from './useModal';
import type { Post, Rankings, Review, ReviewEntry } from './types';
import './ranked-card.css';

export { CardScore } from './Assessment';

export const stamp = (date: string) => new Date(date).toLocaleDateString(undefined, {
  month: 'short', day: 'numeric', year: 'numeric',
});

export function itemSourceUrl(item: Post) {
  const acct = item.account.acct || item.account.username || 'unknown';
  return safeUrl(item.url) || `https://truthsocial.com/@${encodeURIComponent(acct)}/posts/${encodeURIComponent(item.id)}`;
}

export function CardAuthor({ item, headingLevel = 3, rank, permalink }: {
  item: Post; headingLevel?: 2 | 3 | 4; rank?: number; permalink?: string;
}) {
  const acct = item.account.acct || item.account.username;
  const Heading = headingLevel === 2 ? 'h2' : headingLevel === 4 ? 'h4' : 'h3';
  const date = item.created_at && stamp(item.created_at);
  const timestamp = date && <time dateTime={item.created_at}>{date}</time>;
  const handle = acct && <a href={`https://truthsocial.com/@${encodeURIComponent(acct)}`} target="_blank" rel="noreferrer">@{acct}</a>;
  return <div className="ranked-author">
    <Avatar account={item.account} />
    <div>
      <div>{rank !== undefined && <span className="rank-number" aria-label={`Rank ${rank}`}>#{rank}</span>}
        <Heading>{item.account.display_name || acct || 'Unknown account'}</Heading>{item.account.verified && <Verified />}</div>
      <div className="rank-author-meta">{handle}
        {timestamp && (permalink ? <a href={permalink} aria-label={`Open post from ${date}`}>{timestamp}</a> : timestamp)}
      </div>
    </div>
  </div>;
}

export function CardOriginal({ item, entry, kind, hideHighlights = false }: {
  item: Post; entry?: ReviewEntry; kind: 'post' | 'comment'; hideHighlights?: boolean;
}) {
  const hasText = !!cleanText(item.content_text).trim();
  if (!hasText && !item.media_attachments?.some(attachment => safeUrl(attachment.url) || safeUrl(attachment.preview_url))
      && !entry?.result?.fact_check?.screenshot_transcripts?.length) {
    return <p className="rank-attachment-note">Original unavailable.</p>;
  }
  return <>
    {hasText && <div className="rank-comment-copy" role="group" aria-label={`Original ${kind}`} data-testid="card-original">
      <TextContent text={item.content_text} entry={hideHighlights ? undefined : entry}
        author={item.account.acct || item.account.username} hideAnnotationNotes />
    </div>}
    <Media post={item} entry={entry} hideHighlights={hideHighlights} hideAnnotationNotes />
  </>;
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
};

export function CardReview({ entry, onOpen, children, ...card }: Omit<CardActionProps, 'review'> & {
  entry?: ReviewEntry; onOpen: () => void; children?: ReactNode;
}) {
  const review = entry?.result;
  return <footer className="rank-comment-review" aria-label={review ? 'TruthSorta review notes' : 'Card actions'}>
    {review && <>
      <CardFacts item={card.item} entry={entry} pravda={card.ranking === 'untruthful'} onOpen={onOpen} />
      <CardTeaching review={review} />
    </>}
    <div className="rank-card-footer">
      {review && <button type="button" className="text-button" aria-haspopup="dialog" onClick={modalTrigger(onOpen)}>Review &amp; sources</button>}
      <CardShareImage {...card} review={review} />
      <a href={itemSourceUrl(card.item)} target="_blank" rel="noreferrer" aria-label={`View original ${card.kind}`}>Original<ArrowUpRight size={14} aria-hidden="true" /></a>
      {children}
    </div>
  </footer>;
}

function CardShareImage({ item, review, kind, parent, rank, ranking }: CardActionProps) {
  const [sharing, setSharing] = useState(false);
  const [failed, setFailed] = useState(false);
  const inFlight = useRef(false);
  async function share() {
    if (inFlight.current) return;
    inFlight.current = true;
    setSharing(true);
    setFailed(false);
    try {
      await shareReceipt(item, review, itemSourceUrl(item), {kind, parent, rank, ranking});
    } catch {
      setFailed(true);
    } finally {
      inFlight.current = false;
      setSharing(false);
    }
  }
  return <>
    <button type="button" className="text-button receipt-action" onClick={share} disabled={sharing}>
      <ImageDown aria-hidden="true" size={15} />{sharing ? 'Making image…' : 'Share as image'}
    </button>
    {failed && <p className="receipt-error" role="status">The image couldn’t be created. Try again.</p>}
  </>;
}
