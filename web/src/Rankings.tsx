import { useEffect, useRef, useState } from 'react';
import { BookOpen, Info, LoaderCircle, RefreshCw } from 'lucide-react';
import { editorialTags, postTags, type EditorialTag } from './Editorial';
import { RankedCard } from './RankedCard';
import { stamp } from './ReviewCard';
import { fetchRankings, reviewKey, reviews } from './api';
import { commenterBadges } from './commenterBadges';
import { completedReview, displayHarm, factBrief, reviewReading } from './reviewStatus';
import { rankingCategoryNames, type ArchiveCallback, type Post, type RankingContext, type Rankings, type ReviewEntry } from './types';

const tabs = ['untruthful', 'harmful', 'commenters'] as const;
type Tab = typeof tabs[number];
const countFormat = new Intl.NumberFormat();

export function RankingsView({ entries, callbacks, onDetails }: {
  entries: Map<string, ReviewEntry>; callbacks?: Record<string, ArchiveCallback>;
  onDetails: (item: Post, parent?: Post, rankingContext?: RankingContext) => void;
}) {
  const [tab, setTab] = useState<Tab>('untruthful');
  const [tag, setTag] = useState<EditorialTag | null>(null);
  function selectTab(value: Tab) { setTab(value); setTag(null); }
  const [data, setData] = useState<Rankings | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const mounted = useRef(false);
  const inFlight = useRef(false);
  async function load() {
    if (inFlight.current) return;
    inFlight.current = true; setLoading(true); setError(false);
    try {
      const result = await fetchRankings();
      if (!mounted.current) return;
      [...result.untruthful_posts, ...result.harmful_posts, ...result.commenters].forEach(row => reviews.seed(row.item, row.parent || undefined, row.review));
      setData(result);
    } catch { if (mounted.current) setError(true); }
    finally { inFlight.current = false; if (mounted.current) setLoading(false); }
  }
  useEffect(() => { mounted.current = true; void load(); return () => { mounted.current = false; }; }, []);
  const rows = data ? (tab === 'untruthful' ? data.untruthful_posts : tab === 'harmful' ? data.harmful_posts : data.commenters)
    .filter(({item, review}) => {
      if (!completedReview(review) || !displayHarm(review, reviewReading(item, review))?.score) return false;
      return tab !== 'untruthful' || factBrief(review.fact_check, review).checked.some(claim => claim.verdict === 'mixed' || claim.verdict === 'disputed');
    }) : [];
  const labels = new Map(rows.map(row => [row.item.id, tab === 'commenters' ? [] : postTags(row.item, callbacks?.[row.item.id])]));
  const available = editorialTags.filter(value => rows.some(row => labels.get(row.item.id)?.includes(value)));
  const selectedTag = tag && available.includes(tag) ? tag : null;
  const shown = selectedTag ? rows.filter(row => labels.get(row.item.id)?.includes(selectedTag)) : rows;
  const coverage = data?.coverage;
  const rankedNoun = tab === 'commenters' ? 'account' : 'post';
  const reviewedNoun = tab === 'commenters' ? 'comment' : 'post';
  const reviewedCount = tab === 'commenters' ? coverage?.comments_reviewed : coverage?.posts_reviewed;
  const changed = rows.some(row => { const current = entries.get(reviewKey(row.item, row.parent || undefined))?.result; return current?.fact_check && (current.harm?.score !== row.review.harm?.score || current.fact_check.checked_at !== row.review.fact_check?.checked_at); });
  return <section className="rankings-view" aria-label="Hall of Claims rankings">
    <div className="ranking-tabs" role="tablist" aria-label="Ranking category">{tabs.map((value, index) => <button key={value} id={`ranking-tab-${value}`} role="tab" aria-selected={value === tab} aria-controls="ranking-results" tabIndex={value === tab ? 0 : -1} onClick={() => selectTab(value)} onKeyDown={event => {
      let next: Tab | undefined;
      if (event.key === 'ArrowRight') next = tabs[(index + 1) % tabs.length];
      if (event.key === 'ArrowLeft') next = tabs[(index + tabs.length - 1) % tabs.length];
      if (event.key === 'Home') next = tabs[0]; if (event.key === 'End') next = tabs[2];
      if (next) { event.preventDefault(); selectTab(next); document.getElementById(`ranking-tab-${next}`)?.focus(); }
    }}>{rankingCategoryNames[value]}{value === 'untruthful' && <small>Fact checks</small>}</button>)}</div>
    <div id="ranking-results" role="tabpanel" aria-labelledby={`ranking-tab-${tab}`}>
      <div className="ranking-tools">
          {data && <p className="ranking-sample" aria-live="polite">
            {selectedTag ? `${shown.length} of ${rows.length} ranked posts` : `${rows.length} ranked ${rankedNoun}${rows.length === 1 ? '' : 's'}`}
            {reviewedCount !== undefined && ` · ${countFormat.format(reviewedCount)} ${reviewedNoun}${reviewedCount === 1 ? '' : 's'} reviewed`}
          </p>}
        <button className="icon-button" aria-label="Refresh saved rankings" title="Refresh saved rankings" onClick={load} disabled={loading}><RefreshCw size={18} aria-hidden="true" className={loading ? 'spin' : ''} /></button>
      {data && <details className="ranking-method">
        <summary>Method and coverage</summary>
        {coverage && <dl className="ranking-coverage" aria-label="Review coverage">
          <div><dt>Posts reviewed</dt><dd><strong>{countFormat.format(coverage.posts_reviewed)}</strong> <small>of {countFormat.format(coverage.posts_observed)} observed</small></dd></div>
          <div><dt>Comments reviewed</dt><dd><strong>{countFormat.format(coverage.comments_reviewed)}</strong> <small>of {countFormat.format(coverage.comments_observed)} observed</small></dd></div>
          <div><dt>Qualifying accounts</dt><dd><strong>{countFormat.format(coverage.harmful_commenters)}</strong></dd></div>
        </dl>}
        <p>Up to 20 entries per category. {data.methodology[tab]}</p><p>{data.scope}</p>
        {tab === 'commenters' && <dl className="rank-badge-key" aria-label="Latin badge glossary">
          {Object.values(commenterBadges).map(badge => <div key={badge.name}>
            <dt><span className={`legend-dot ${badge.color}`} aria-hidden="true" /><span lang="la">{badge.name}</span></dt>
            <dd>{badge.glossary}</dd>
          </div>)}
        </dl>}
        {coverage?.oldest_post && coverage?.newest_post && <p>Posts observed from {stamp(coverage.oldest_post)} to {stamp(coverage.newest_post)}.</p>}
        <p>Updated <time dateTime={data.generated_at}>{new Date(data.generated_at).toLocaleString(undefined, {dateStyle: 'medium', timeStyle: 'short'})}</time></p>
      </details>}
      </div>
      {loading && !data && <div className="rankings-loading" role="status"><LoaderCircle aria-hidden="true" size={22} className="spin" /><span>Loading rankings…</span></div>}
      {error && <div className="feed-error" role="alert"><Info aria-hidden="true" size={22} /><h2>The Hall of Claims couldn’t be loaded.</h2>{data && <p>Showing the last loaded list.</p>}<button className="secondary-button" onClick={load}>Try again</button></div>}
      {!!available.length && <div className="editorial-tags rank-tag-filters" role="group" aria-label="Editorial tags">
        {available.map(value => <button key={value} aria-pressed={selectedTag === value} onClick={() => setTag(selectedTag === value ? null : value)}>{value}</button>)}
      </div>}
      {changed && <p className="ranking-count" role="status">A review changed. Refresh to update the rankings.</p>}
      {shown.map(row => <RankedCard key={`${tab}-${row.item.id}`} row={row} category={tab}
        onOpen={() => onDetails(row.item, row.parent || undefined, {entry: row, category: tab, tags: labels.get(row.item.id)})} />)}
      {!loading && !error && data && rows.length === 0 && <div className="empty-feed"><BookOpen aria-hidden="true" size={30} /><h2>No qualifying {tab === 'commenters' ? 'comments' : 'posts'} yet.</h2><p>{tab === 'untruthful' ? 'No saved posts have a disputed or mixed claim backed by sources.' : tab === 'commenters' ? 'No reviewed replies in this sample qualified for the ranking.' : 'No saved post in this sample met the harm threshold.'}</p></div>}
    </div>
  </section>;
}
