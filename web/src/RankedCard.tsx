import { ReviewCard } from './ReviewCard';
import { reviewHash, type ReviewTarget } from './readerLinks';
import type { RankingEntry, Rankings, ReviewEntry } from './types';

export function RankedCard({ row, entry = {status: 'done', result: row.review}, category, onOpen }: {
  row: RankingEntry; entry?: ReviewEntry; category: keyof Rankings['methodology'];
  onOpen: (target: ReviewTarget) => void;
}) {
  const {item, rank} = row;
  const acct = item.account.acct || item.account.username || 'unknown';
  const kind = category === 'commenters' ? 'comment' : 'post';
  const permalink = kind === 'post' ? `#post-${item.id}` : row.parent ? reviewHash(row.parent.id, item.id) : undefined;

  return <article className="ranked-card capture-card ranked-comment-card" id={`ranked-item-${item.id}`} tabIndex={-1} aria-label={`Rank ${rank}, ${kind} by @${acct}`} data-testid="ranked-card">
    <ReviewCard item={item} entry={entry} kind={kind} parent={row.parent} permalink={permalink}
      rank={rank} ranking={category} onOpen={onOpen} />
  </article>;
}
