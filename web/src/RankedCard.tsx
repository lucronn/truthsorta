import { CardAuthor, CardOriginal, CardReview, CardScore, type ReviewSection } from './ReviewCard';
import { reviewHash } from './readerLinks';
import type { RankingContext, RankingEntry, Rankings, ReviewEntry } from './types';

export function RankedCard({ row, category, tieBreak, onOpen }: {
  row: RankingEntry; category: keyof Rankings['methodology']; tieBreak?: RankingContext['tieBreak'];
  onOpen: (section: ReviewSection) => void;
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
      <div className="rank-card-ratings"><CardScore item={item} review={review} pravda={category === 'untruthful'} factualityPoints={risk} replyScore={kind === 'comment'} onOpen={onOpen} />
        {tieBreak && category !== 'untruthful' && <small className="rank-tie-value">Factuality risk {row.factuality_points}/60</small>}
      </div>
    </header>
    <CardOriginal item={item} entry={entry} kind={kind} />
    <CardReview item={item} entry={entry} kind={kind} parent={row.parent} rank={rank} ranking={category} factualityPoints={risk} onOpen={onOpen} />
  </article>;
}
