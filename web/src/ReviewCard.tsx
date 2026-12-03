import { useRef, useState, type ReactNode } from 'react';
import { ArrowUpRight, ImageDown } from 'lucide-react';
import { safeUrl } from './api';
import { christianJudgment, leadingChristianObservation } from './ChristianAlignment';
import { Avatar, TextContent, Verified } from './PostContent';
import { shareReceipt } from './receipt';
import { factBrief, groundedFindings, reviewReading } from './reviewStatus';
import { scriptureExcerpt } from './scriptureExcerpts';
import { cleanText } from './text';
import { modalTrigger } from './useModal';
import type { Post, Rankings, Review, ReviewEntry } from './types';
import './ranked-card.css';

export { CardScore } from './Assessment';

export const stamp = (date: string) => new Date(date).toLocaleDateString(undefined, {
  month: 'short', day: 'numeric', year: 'numeric',
});

function shortenSummary(text: string, limit: number) {
  if (text.length <= limit) return text;
  const prefix = text.slice(0, limit);
  const boundary = prefix.lastIndexOf(' ');
  return `${prefix.slice(0, boundary > limit / 2 ? boundary : prefix.length).trimEnd()}…`;
}

const targetCategories = new Set([
  'coded_hate', 'conspiratorial_targeting', 'credible_threat_language', 'dehumanization',
  'direct_violence', 'dog_whistle', 'exclusionary_rhetoric', 'extreme_hostility', 'harassment',
  'harassment_campaign', 'hate_slur', 'incitement', 'scapegoating',
]);

export function identifiedTargets(item: Post, review?: Review | null): string[] {
  const targets = new Map<string, string>();
  for (const finding of groundedFindings(item, review)) {
    const target = finding.target?.trim();
    if (target && targetCategories.has(finding.category)) {
      targets.set(target.toLowerCase(), target);
    }
  }
  const embedded = new Set([...targets.keys()].flatMap(target =>
    target.includes(',') ? target.split(',').map(name => name.trim()) : []));
  return [...targets].filter(([key]) => !embedded.has(key)).map(([, target]) => target);
}

export function CardTargets({ targets }: { targets: string[] }) {
  if (!targets.length) return null;
  const summary = targets.slice(0, 2).map(target => shortenSummary(target, 95)).join(' · ');
  return <p className="rank-targets"><strong>Targets</strong>{' '}{summary}
    {targets.length > 2 && ` · +${targets.length - 2} in full review`}
  </p>;
}

export function CardReading({ item, review, preferClaims = false }: { item: Post; review: Review; preferClaims?: boolean }) {
  const note = reviewReading(item, review).note;
  const fact = review.fact_check;
  const claim = fact && (preferClaims || !note) ? factBrief(fact, review).shown[0] : undefined;
  const label = claim ? {supported: 'Supported', mixed: 'Mixed evidence', disputed: 'Correction'}[claim.verdict] : note?.label;
  const text = claim?.report || note?.text;
  if (!text) return null;
  const links = claim?.links || note?.sources.slice(0, 2).map(source => [source.url, source.title]);
  return <div className="card-reading">
    <p>{label && <strong>{label} </strong>}{text}</p>
    {!!links?.length && <ul aria-label="Sources for this finding">{links.map(([url, title]) =>
      <li key={url}><a href={url} target="_blank" rel="noreferrer">{title}<ArrowUpRight size={12} aria-hidden="true" /></a></li>)}</ul>}
  </div>;
}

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

export function CardOriginal({ item, entry, kind, hideColorKey = false }: {
  item: Post; entry?: ReviewEntry; kind: 'post' | 'comment'; hideColorKey?: boolean;
}) {
  if (!cleanText(item.content_text).trim()) return null;
  const body = <TextContent text={item.content_text} entry={entry}
    author={item.account.acct || item.account.username} hideColorKey={hideColorKey} />;
  return <div className="rank-comment-copy" role="group" aria-label={`Original ${kind}`} data-testid="card-original">{body}</div>;
}

export function CardTeaching({ review }: { review: Review }) {
  const assessment = review.christlike;
  const verdict = assessment?.verdict;
  if (!verdict || verdict === 'unclear' && assessment.evidence_note) return null;
  const observation = leadingChristianObservation(assessment.signals);
  const scripture = observation?.scripture;
  const verse = scripture && scriptureExcerpt(scripture.reference);
  const url = verse?.url || safeUrl(scripture?.url);
  const reference = verse?.label || scripture?.reference;
  const judgment = christianJudgment(verdict, review.content_harm?.level ?? review.fact_check?.content_harm.level);
  const status = judgment?.label || 'No clear comparison';
  const reading = observation && (observation.application.length <= 150 || observation.behavior === scripture?.reference
    ? observation.application : observation.behavior);
  return <section className={`rank-teaching${scripture ? '' : ' rank-teaching-empty'}`} aria-label="Christian teaching" data-testid="ranked-teaching">
    <div className="rank-teaching-heading">
      <h4>White Jesus says</h4>
      <span className={`rank-teaching-status christian-${verdict}${judgment?.label === 'HELL' ? ' judgment-hell' : ''}`}>
        {judgment && <span lang="la" className="rank-teaching-latin">{judgment.latin}</span>}
        <span>{status}</span>
      </span>
    </div>
    {reading && <p className="rank-teaching-reading">{observation?.source === 'image' && 'Shared image · '}{reading}</p>}
    {scripture && <dl className="rank-scripture-row">
      <dt>{url ? <a href={url} target="_blank" rel="noreferrer">{reference}</a> : reference}
        {verse && <small title="World English Bible Classic">WEB</small>}
      </dt>
      <dd>{verse ? <q cite={url}>{verse.quote}</q> : <span>Teaching summary · {scripture.teaching}</span>}</dd>
    </dl>}
  </section>;
}

type CardActionProps = {
  item: Post; review?: Review | null; kind: 'post' | 'comment'; parent?: Post | null; rank?: number; ranking?: keyof Rankings['methodology'];
};

export function CardActions({ onOpen, children, ...card }: CardActionProps & { onOpen: () => void; children?: ReactNode }) {
  return <div className="rank-card-footer">
    {children}
    {card.review && <button type="button" className="text-button" aria-haspopup="dialog" onClick={modalTrigger(onOpen)}>Review &amp; sources</button>}
    <CardShareImage {...card} />
    <a href={itemSourceUrl(card.item)} target="_blank" rel="noreferrer" aria-label={`View original ${card.kind}`}>Original<ArrowUpRight size={14} aria-hidden="true" /></a>
  </div>;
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
