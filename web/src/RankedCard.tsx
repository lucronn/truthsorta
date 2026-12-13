import { CardAuthor, CardOriginal, CardReview, CardScore } from './ReviewCard';
import { reviewHash, type ReviewTarget } from './readerLinks';
import type { RankingEntry, Rankings, ReviewEntry } from './types';

export function RankedCard({ row, category, onOpen }: {
  row: RankingEntry; category: keyof Rankings['methodology'];
  onOpen: (target: ReviewTarget) => void;
}) {
  const {item, review, rank} = row;
  const entry: ReviewEntry = {status: 'done', result: review};
  const acct = item.account.acct || item.account.username || 'unknown';
  const kind = category === 'commenters' ? 'comment' : 'post';
  const risk = category === 'untruthful' ? row.factuality_points : undefined;
  const permalink = kind === 'post' ? `#post-${item.id}` : row.parent ? reviewHash(row.parent.id, item.id) : undefined;

  return <article className="ranked-card capture-card ranked-comment-card" id={`ranked-item-${item.id}`} tabIndex={-1} aria-label={`Rank ${rank}, ${kind} by @${acct}`} data-testid="ranked-card">
    <header className="rank-comment-header">
      <CardAuthor item={item} rank={rank} headingLevel={2} permalink={permalink} />
      <CardScore item={item} review={review} pravda={category === 'untruthful'} factualityPoints={risk} replyScore={kind === 'comment'} onOpen={onOpen} />
    </header>
    <CardOriginal item={item} entry={entry} kind={kind} onPassage={onOpen} />
    <CardReview item={item} entry={entry} kind={kind} parent={row.parent} rank={rank} ranking={category} factualityPoints={risk} onOpen={onOpen} />
  </article>;
}
