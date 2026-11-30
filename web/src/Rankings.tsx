import { useEffect, useRef, useState } from 'react';
import { BookOpen, Info, LoaderCircle, RefreshCw } from 'lucide-react';
import { editorialTags, postTags, type EditorialTag } from './Editorial';
import { RankedCard, stamp } from './RankedCard';
import { fetchRankings, reviewKey, reviews } from './api';
import { commenterBadges } from './commenterBadges';
import { completedReview } from './reviewStatus';
import type { ArchiveCallback, Post, Rankings, ReviewEntry } from './types';

const tabs = ['untruthful', 'harmful', 'commenters'] as const;
type Tab = typeof tabs[number];
const tabLabels = { untruthful: 'Pravda', harmful: 'Harmful posts', commenters: 'Commenters' };
const titles = { untruthful: 'The receipts disagree', harmful: 'Most harmful posts', commenters: 'Most harmful comments' };
const countFormat = new Intl.NumberFormat();

export function RankingsView({ entries, callbacks, onDetails }: {
  entries: Map<string, ReviewEntry>; callbacks?: Record<string, ArchiveCallback>;
  onDetails: (item: Post, parent?: Post) => void;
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
    .filter(row => completedReview(row.review)) : [];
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
    }}>{tabLabels[value]}</button>)}</div>
    <div id="ranking-results" role="tabpanel" aria-labelledby={`ranking-tab-${tab}`}>
      <div className="ranking-section-heading">
        <div><h2>{titles[tab]}</h2>
          {data && <p aria-live="polite">
            {selectedTag ? `${shown.length} of ${rows.length} ranked posts · ${selectedTag}` : `${rows.length} ranked ${rankedNoun}${rows.length === 1 ? '' : 's'}`}
            {reviewedCount !== undefined && ` · ${countFormat.format(reviewedCount)} ${reviewedNoun}${reviewedCount === 1 ? '' : 's'} reviewed`}
          </p>}
        </div>
        <button className="icon-button" aria-label="Refresh saved rankings" title="Refresh saved rankings" onClick={load} disabled={loading}><RefreshCw size={18} aria-hidden="true" className={loading ? 'spin' : ''} /></button>
      </div>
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
      {loading && !data && <div className="rankings-loading" role="status"><LoaderCircle size={22} className="spin" /><span>Opening the Hall of Claims…</span></div>}
      {error && <div className="feed-error" role="alert"><Info size={22} /><h3>The Hall of Claims couldn’t be loaded.</h3>{data && <p>Showing the last loaded list.</p>}<button className="secondary-button" onClick={load}>Try again</button></div>}
      {!!available.length && <div className="editorial-tags rank-tag-filters" role="group" aria-label="Editorial tags">
        <button aria-pressed={!selectedTag} onClick={() => setTag(null)}>All tags</button>
        {available.map(value => <button key={value} aria-pressed={selectedTag === value} onClick={() => setTag(value)}>{value}</button>)}
      </div>}
      {changed && <p className="ranking-count" role="status">Refresh the rankings to include the updated review in the scores and ordering.</p>}
      {shown.map(row => <RankedCard key={`${tab}-${row.item.id}`} row={row} tags={labels.get(row.item.id)} category={tab} onOpen={() => onDetails(row.item, row.parent || undefined)} />)}
      {!loading && !error && data && rows.length === 0 && <div className="empty-feed"><BookOpen size={30} /><h3>No qualifying {tab === 'commenters' ? 'comments' : 'posts'} yet.</h3><p>{tab === 'untruthful' ? 'This list requires sourced disputed or mixed claims. Missing evidence does not count as falsehood.' : tab === 'commenters' ? 'Accounts appear here when a completed review identifies harm in a substantive comment from the first 100 replies.' : 'No completed Trump post review has identified harm in the saved sample.'}</p></div>}
    </div>
  </section>;
}
