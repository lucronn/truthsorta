import { useEffect, useRef, useState } from 'react';
import { readRating, saveRating, useRating } from './communityRatings';
import { ratingLevels, type CommunityLevel } from './types';

const labels: Record<CommunityLevel, string> = {none: 'None', low: 'Low', moderate: 'Moderate', high: 'High'};
const countLabel = (count: number, community = false) =>
  `${count.toLocaleString()}${community ? ' community' : ''} ${count === 1 ? 'rating' : 'ratings'}`;
const errors = {
  read: 'Ratings unavailable.',
  save: 'Couldn’t confirm your rating. Choose again to retry.',
  storage: 'Allow browser storage to save your rating.',
};

export function CommunityHarmRating({itemID}: {itemID: string}) {
  const group = useRef<HTMLDivElement>(null);
  const [interacted, setInteracted] = useState(false);
  const {summary, saving, error} = useRating(itemID);
  useEffect(() => {
    const element = group.current;
    if (!element || !('IntersectionObserver' in window)) { readRating(itemID); return; }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        readRating(itemID);
        observer.disconnect();
      }
    }, {rootMargin: '240px'});
    observer.observe(element);
    return () => observer.disconnect();
  }, [itemID]);

  const selected = summary?.your_rating;
  const message = error ? errors[error] : saving ? 'Saving your rating…' :
    interacted && selected ? `Your rating is ${labels[selected]}.` : '';
  let totalLabel = error ? '' : 'Loading ratings…';
  if (summary) totalLabel = summary.total ? countLabel(summary.total, true) : 'No ratings yet';
  return <div className="community-rating" role="group" aria-label="Community harm rating" ref={group}>
    <div className="community-rating-heading">
      <strong>Rate the harm</strong>
      <span>{totalLabel}{selected && ` · You chose ${labels[selected]}`}</span>
    </div>
    <div className="community-rating-options">
      {ratingLevels.map(level => {
        const count = summary?.counts[level];
        const description = [count === undefined ? '' : countLabel(count), level === 'high' ? 'Includes the most severe harm.' : ''].filter(Boolean).join('. ');
        return <button key={level} type="button" aria-label={labels[level]} aria-pressed={selected === level}
          aria-disabled={!!saving} aria-description={description || undefined}
          title={level === 'high' ? 'Includes the most severe harm' : undefined}
          onClick={() => { setInteracted(true); void saveRating(itemID, level); }}>
          {labels[level]}<span aria-hidden="true">{count?.toLocaleString() ?? '–'}</span>
        </button>;
      })}
    </div>
    <div className={error || saving ? 'community-rating-feedback' : 'visually-hidden'} role="status" aria-atomic="true">
      {message}
      {error === 'read' && <button className="text-button" type="button" onClick={() => readRating(itemID)}>Retry ratings</button>}
    </div>
  </div>;
}
