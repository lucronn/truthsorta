import { CardAuthor, CardOriginal, CardReview, CardScore } from './ReviewCard';
import type { RankingEntry, Rankings, ReviewEntry } from './types';

export function RankedCard({ row, category, onOpen }: {
  row: RankingEntry; category: keyof Rankings['methodology']; onOpen: () => void;
}) {
  const {item, review, rank} = row;
  const entry: ReviewEntry = {status: 'done', result: review};
  const acct = item.account.acct || item.account.username || 'unknown';
  const kind = category === 'commenters' ? 'comment' : 'post';

  return <article className="ranked-card capture-card ranked-comment-card" id={`ranked-item-${item.id}`} aria-label={`Rank ${rank}, ${kind} by @${acct}`} data-testid="ranked-card">
    <header className="rank-comment-header">
      <CardAuthor item={item} rank={rank} headingLevel={2} permalink={kind === 'post' ? `#post-${item.id}` : undefined} />
      <CardScore item={item} review={review} pravda={category === 'untruthful'} onOpen={onOpen} />
    </header>
    <CardOriginal item={item} entry={entry} kind={kind} />
    <CardReview item={item} entry={entry} kind={kind} parent={row.parent} rank={rank} ranking={category} onOpen={onOpen} />
  </article>;
}
