import { useEffect, useRef, useState } from 'react';
import { BookOpen, Info, LoaderCircle, RefreshCw } from 'lucide-react';
import { editorialTags, postTags, type EditorialTag } from './Editorial';
import { RankedCard } from './RankedCard';
import { stamp, type ReviewSection } from './ReviewCard';
import { fetchRankings, reviewKey, reviews } from './api';
import { commenterBadges } from './commenterBadges';
import { completedReview, displayHarm, factBrief, reviewReading } from './reviewStatus';
import { rankingCategoryNames, type ArchiveCallback, type Post, type RankingContext, type RankingEntry, type Rankings, type ReviewEntry } from './types';

const tabs = ['untruthful', 'harmful', 'commenters'] as const;
type Tab = typeof tabs[number];
const countFormat = new Intl.NumberFormat();
const tagKeys: Record<EditorialTag, string> = {'Repeat Claim': 'repeat-claim', 'ALL CAPS Alert': 'all-caps-alert', 'Act of God': 'act-of-god'};

function hallSelection(hash: string) {
  const params = new URLSearchParams(hash.split('?')[1]);
  const tab = tabs.find(value => value === params.get('tab')) ?? 'untruthful';
  const tag = tab !== 'commenters' && editorialTags.find(value => tagKeys[value] === params.get('tag'));
  return {tab, tag: tag || null};
}

function tieBreaker(row: RankingEntry, rows: RankingEntry[], tab: Tab): RankingContext['tieBreak'] {
  const tied = rows.filter(other => other.item.id !== row.item.id && (tab === 'untruthful'
    ? other.factuality_points === row.factuality_points : other.review.harm?.score === row.review.harm?.score));
  if (!tied.length) return;
  if (tied.some(other => other.review.harm?.score === row.review.harm?.score && other.factuality_points === row.factuality_points)) return 'id';
  return tab === 'untruthful' ? 'harm' : 'factuality';
}

export function RankingsView({ entries, callbacks, onDetails, hash, onNavigate }: {
  entries: Map<string, ReviewEntry>; callbacks?: Record<string, ArchiveCallback>;
  onDetails: (item: Post, parent?: Post, rankingContext?: RankingContext, section?: ReviewSection) => void;
  hash: string; onNavigate: (hash: string) => void;
}) {
  const {tab, tag} = hallSelection(hash);
  function select(nextTab: Tab, nextTag: EditorialTag | null = null) {
    const params = new URLSearchParams();
    if (nextTab !== 'untruthful') params.set('tab', nextTab);
    if (nextTag) params.set('tag', tagKeys[nextTag]);
    onNavigate('#hall-of-claims' + (params.size ? '?' + params : ''));
  }
  const [data, setData] = useState<Rankings | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const mounted = useRef(false);
  const inFlight = useRef(false);
  async function load(refresh = false) {
    if (inFlight.current) return;
    inFlight.current = true; setLoading(true); setError(false);
    try {
      const result = await fetchRankings(refresh);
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
  const shown = tag ? rows.filter(row => labels.get(row.item.id)?.includes(tag)) : rows;
  const coverage = data?.coverage;
  const ties = new Map(rows.map(row => [row.item.id, tieBreaker(row, rows, tab)]));
  const tiesPresent = shown.some(row => ties.get(row.item.id));
  const canFilter = tab !== 'commenters' && rows.length > 0;
  const canJump = shown.length >= 6;
  const changed = rows.some(row => { const current = entries.get(reviewKey(row.item, row.parent || undefined))?.result; return current?.fact_check && (current.harm?.score !== row.review.harm?.score || current.fact_check.checked_at !== row.review.fact_check?.checked_at); });
  return <section className="rankings-view" aria-label="Hall of Claims rankings">
    <div className="ranking-tabs" role="tablist" aria-label="Ranking category">{tabs.map((value, index) => <button key={value} id={`ranking-tab-${value}`} role="tab" aria-selected={value === tab} aria-controls="ranking-results" tabIndex={value === tab ? 0 : -1} onClick={() => select(value)} onKeyDown={event => {
      let next: Tab | undefined;
      if (event.key === 'ArrowRight') next = tabs[(index + 1) % tabs.length];
      if (event.key === 'ArrowLeft') next = tabs[(index + tabs.length - 1) % tabs.length];
      if (event.key === 'Home') next = tabs[0]; if (event.key === 'End') next = tabs[2];
      if (next) { event.preventDefault(); select(next); document.getElementById(`ranking-tab-${next}`)?.focus(); }
    }}>{rankingCategoryNames[value]}</button>)}</div>
    <div id="ranking-results" role="tabpanel" aria-labelledby={`ranking-tab-${tab}`}>
      <div className="ranking-tools">
          {data && <p className="ranking-sample" aria-live="polite">
            {tab === 'commenters' && coverage ? <>{rows.length} of {countFormat.format(coverage.harmful_commenters)} qualifying {coverage.harmful_commenters === 1 ? 'account' : 'accounts'} · Highest-scoring reply per account</>
              : tag ? `${shown.length} of ${rows.length} ranked posts` : coverage ? `${rows.length} of ${countFormat.format(coverage.posts_reviewed)} reviewed ${coverage.posts_reviewed === 1 ? 'post' : 'posts'}`
              : `${rows.length} ranked ${rows.length === 1 ? 'post' : 'posts'}`}
          </p>}
        <button className="icon-button" aria-label="Refresh saved rankings" title="Refresh saved rankings" onClick={() => void load(true)} disabled={loading}><RefreshCw size={18} aria-hidden="true" className={loading ? 'spin' : ''} /></button>
      {(canFilter || canJump) && <details key={tab} className="ranking-method rank-list-options">
        <summary>{tag ?? (canFilter ? canJump ? 'Filter & jump' : 'Filter' : 'Jump to rank')}</summary>
        <div className="rank-options-body">
          {canFilter && <div className="editorial-tags rank-tag-filters" role="group" aria-label="Editorial tags">
            {editorialTags.map(value => {
              const count = rows.filter(row => labels.get(row.item.id)?.includes(value)).length;
              return <button key={value} aria-pressed={tag === value} disabled={!count && tag !== value} onClick={() => select(tab, tag === value ? null : value)}>
                {value} <span>{count}</span>
              </button>;
            })}
          </div>}
          {canJump && <select aria-label="Jump to rank" value="" onChange={event => {
            const card = document.getElementById(`ranked-item-${event.target.value}`);
            card?.focus({preventScroll: true});
            card?.scrollIntoView({block: 'start'});
          }}>
            <option value="" disabled>Jump to rank</option>
            {shown.map(row => <option key={row.item.id} value={row.item.id}>#{row.rank}</option>)}
          </select>}
        </div>
      </details>}
      {data && <details className="ranking-method">
        <summary aria-label="Method and coverage">Method</summary>
        {tiesPresent && !/\bties\b/i.test(data.methodology[tab]) && <p>Ties use {tab === 'untruthful' ? 'higher harm' : 'higher factuality risk'}, then newest {tab === 'commenters' ? 'reply' : 'post'} ID.</p>}
        {coverage && <dl className="ranking-coverage" aria-label="Review coverage">
          <div><dt>Posts reviewed</dt><dd><strong>{countFormat.format(coverage.posts_reviewed)}</strong> <small>of {countFormat.format(coverage.posts_observed)} observed</small></dd></div>
          <div><dt>Comments reviewed</dt><dd><strong>{countFormat.format(coverage.comments_reviewed)}</strong> <small>of {countFormat.format(coverage.comments_observed)} observed</small></dd></div>
          <div><dt>Qualifying accounts</dt><dd><strong>{countFormat.format(coverage.harmful_commenters)}</strong></dd></div>
        </dl>}
        <p>Up to 20 entries per category. {data.methodology[tab]}</p><p>{data.scope}</p>
        <p>A partial score covers the harm documented in the available evidence.</p>
        {tab === 'commenters' && <dl className="rank-badge-key" aria-label="Latin badge glossary">
          {Object.values(commenterBadges).map(badge => <div key={badge.name}>
            <dt><span lang="la">{badge.name}</span> ({badge.translation})</dt>
            <dd>{badge.glossary}</dd>
          </div>)}
        </dl>}
        {coverage?.oldest_post && coverage?.newest_post && <p>Posts observed from {stamp(coverage.oldest_post)} to {stamp(coverage.newest_post)}.</p>}
        <p>Updated <time dateTime={data.generated_at}>{new Date(data.generated_at).toLocaleString(undefined, {dateStyle: 'medium', timeStyle: 'short'})}</time></p>
      </details>}
      </div>
      {loading && !data && <div className="rankings-loading" role="status"><LoaderCircle aria-hidden="true" size={22} className="spin" /><span>Loading rankings…</span></div>}
      {error && <div className="feed-error" role="alert"><Info aria-hidden="true" size={22} /><h2>The Hall of Claims couldn’t be loaded.</h2>{data && <p>Showing the last loaded list.</p>}<button className="secondary-button" onClick={() => void load(true)}>Try again</button></div>}
      {changed && <p className="ranking-count" role="status">A review changed. Refresh to update the rankings.</p>}
      {shown.map(row => <RankedCard key={`${tab}-${row.item.id}`} row={row} category={tab} tieBreak={ties.get(row.item.id)}
        onOpen={section => onDetails(row.item, row.parent || undefined, {entry: row, category: tab, tags: labels.get(row.item.id), tieBreak: ties.get(row.item.id)}, section)} />)}
      {tag && data && rows.length > 0 && shown.length === 0 && <div className="empty-feed"><p>No ranked posts match {tag}.</p><button className="secondary-button" onClick={() => select(tab)}>Clear tag</button></div>}
      {!loading && !error && data && rows.length === 0 && <div className="empty-feed"><BookOpen aria-hidden="true" size={30} /><h2>No qualifying {tab === 'commenters' ? 'comments' : 'posts'} yet.</h2><p>{tab === 'untruthful' ? 'No saved posts have a disputed or mixed claim backed by sources.' : tab === 'commenters' ? 'No reviewed replies in this sample qualified for the ranking.' : 'No saved post in this sample met the harm threshold.'}</p></div>}
    </div>
  </section>;
}
