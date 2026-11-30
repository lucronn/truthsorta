import { useRef, useState, type ReactNode } from 'react';
import { ImageDown } from 'lucide-react';
import { safeUrl } from './api';
import { christianJudgment, leadingChristianObservation } from './ChristianAlignment';
import { Avatar, TextContent, Verified } from './PostContent';
import { shareReceipt } from './receipt';
import { scriptureExcerpt } from './scriptureExcerpts';
import { cleanText } from './text';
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

export function identifiedTargets(review?: Review | null): string[] {
  const targets = new Map<string, string>();
  for (const finding of review?.fact_check?.content_harm.findings || []) {
    const target = finding.target?.trim();
    if (target && finding.status === 'identified' && targetCategories.has(finding.category)) {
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

export function itemSourceUrl(item: Post) {
  const acct = item.account.acct || item.account.username || 'unknown';
  return safeUrl(item.url) || `https://truthsocial.com/@${encodeURIComponent(acct)}/posts/${encodeURIComponent(item.id)}`;
}

export function CardHeader({ children }: { children?: ReactNode }) {
  return <header className="rank-capture-header">
    <span className="rank-capture-brand"><img src="/brand/truthsorta-mark.svg" alt="" />TruthSorta</span>
    {children}
  </header>;
}

export function CardAuthor({ item, inlineDate = false, headingLevel = 3 }: {
  item: Post; inlineDate?: boolean; headingLevel?: 2 | 3 | 4;
}) {
  const acct = item.account.acct || item.account.username;
  const Heading = headingLevel === 2 ? 'h2' : headingLevel === 4 ? 'h4' : 'h3';
  const timestamp = item.created_at && <time dateTime={item.created_at}>{stamp(item.created_at)}</time>;
  const handle = acct && <a href={`https://truthsocial.com/@${encodeURIComponent(acct)}`} target="_blank" rel="noreferrer">@{acct}</a>;
  return <div className="ranked-author">
    <Avatar account={item.account} />
    <div>
      <div><Heading>{item.account.display_name || acct || 'Unknown account'}</Heading>{item.account.verified && <Verified />}</div>
      {inlineDate ? <div className="rank-author-meta">{handle}{timestamp}</div> : handle}
    </div>
    {!inlineDate && timestamp}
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
  const scripture = leadingChristianObservation(assessment.signals)?.scripture;
  const verse = scripture && scriptureExcerpt(scripture.reference);
  const url = verse?.url || safeUrl(scripture?.url);
  const reference = verse?.label || scripture?.reference;
  const judgment = christianJudgment(verdict, review.content_harm?.level ?? review.fact_check?.content_harm.level);
  const status = judgment ? `Judgment: ${judgment.label}` : 'No clear comparison';
  return <section className={`rank-teaching${scripture ? '' : ' rank-teaching-empty'}`} aria-label="Christian teaching" data-testid="ranked-teaching">
    <div className="rank-teaching-heading">
      <h4>White Jesus says</h4>
      <span className={`rank-teaching-status christian-${verdict}${judgment?.label === 'HELL' ? ' judgment-hell' : ''}`}>
        {judgment && <span lang="la" className="rank-teaching-latin">{judgment.latin}</span>}
        <span>{status}</span>
      </span>
    </div>
    {scripture && <dl className="rank-scripture-row">
      <dt>{url ? <a href={url} target="_blank" rel="noreferrer">{reference}</a> : reference}
        {verse && <small title="World English Bible Classic">WEB</small>}
      </dt>
      <dd>{verse ? <q cite={url}>{verse.quote}</q> : <span>Teaching summary · {shortenSummary(scripture.teaching, 120)}</span>}</dd>
    </dl>}
  </section>;
}

export function CardShareImage({ item, review, kind, parent, rank, ranking }: {
  item: Post; review?: Review | null; kind: 'post' | 'comment'; parent?: Post | null; rank?: number; ranking?: keyof Rankings['methodology'];
}) {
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
