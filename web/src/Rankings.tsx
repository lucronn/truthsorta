import { useEffect, useRef, useState } from 'react';
import { BookOpen, Info, LoaderCircle, RefreshCw } from 'lucide-react';
import { editorialTags, postTags, type EditorialTag } from './Editorial';
import { RankedCard } from './RankedCard';
import { stamp } from './ReviewCard';
import type { ReviewTarget } from './readerLinks';
import { fetchRankings, reviewKey, reviews } from './api';
import { commenterBadges } from './commenterBadges';
import { completedReview, displayHarm, factBrief, reviewReading } from './reviewStatus';
import { rankingCategoryNames, type ArchiveCallback, type Post, type RankingContext, type RankingEntry, type Rankings, type ReviewEntry } from './types';

const tabs = ['untruthful', 'harmful', 'commenters'] as const;
type Tab = typeof tabs[number];
const countFormat = new Intl.NumberFormat();
const tagKeys: Record<EditorialTag, string> = {'Repeat Claim': 'repeat-claim', 'ALL CAPS Alert': 'all-caps-alert', 'Act of God': 'act-of-god'};
const defaultMethod: Record<Tab, string> = {
  untruthful: 'Disputed, mixed and unsupported claims rank by factuality risk.',
  harmful: 'Posts rank by harm score.',
  commenters: 'Each account ranks by its highest-scoring reply.',
};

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
  onDetails: (item: Post, parent?: Post, rankingContext?: RankingContext, target?: ReviewTarget) => void;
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
      return tab !== 'untruthful' || factBrief(review.fact_check, review).checked.some(claim => claim.verdict === 'mixed' || claim.verdict === 'disputed')
        || review.harm_composition?.contributions?.some(claim => claim.verdict === 'unverifiable') === true;
    }) : [];
  const labels = new Map(rows.map(row => [row.item.id, tab === 'commenters' ? [] : postTags(row.item, callbacks?.[row.item.id])]));
  const shown = tag ? rows.filter(row => labels.get(row.item.id)?.includes(tag)) : rows;
  const coverage = data?.coverage;
  const total = tag ? rows.length : tab === 'commenters' ? coverage?.harmful_commenters : coverage?.posts_reviewed;
  const count = countFormat.format(shown.length) + (total != null && total !== shown.length ? ' of ' + countFormat.format(total) : '');
  const sample = tag || !coverage ? 'ranked' : tab === 'commenters' ? 'qualifying' : 'reviewed';
  const unit = tab === 'commenters' ? 'account' : 'post';
  const ties = new Map(rows.map(row => [row.item.id, tieBreaker(row, rows, tab)]));
  const tiesPresent = shown.some(row => ties.get(row.item.id));
  const availableTags = !data || tab === 'commenters' ? [] : editorialTags.map(value => ({
    value, count: rows.filter(row => labels.get(row.item.id)?.includes(value)).length,
  })).filter(({value, count}) => count > 0 || value === tag);
  const canJump = shown.length >= 6;
  const rankJump = canJump && <select aria-label="Jump to rank" value="" onChange={event => {
    const card = document.getElementById(`ranked-item-${event.target.value}`);
    card?.focus({preventScroll: true});
    card?.scrollIntoView({block: 'start'});
  }}>
    <option value="" disabled>Jump to rank</option>
    {shown.map(row => <option key={row.item.id} value={row.item.id}>#{row.rank}</option>)}
  </select>;
  // Rank and tie explanations come from the snapshot. Cards use the same review as the reader.
  const currentEntries = new Map<string, ReviewEntry>();
  let changed = false;
  for (const row of rows) {
    const entry = entries.get(reviewKey(row.item, row.parent || undefined));
    if (!completedReview(entry?.result)) continue;
    currentEntries.set(row.item.id, entry);
    const current = entry.result;
    if (current.harm.score !== row.review.harm?.score ||
        current.harm_composition?.factuality_risk !== row.review.harm_composition?.factuality_risk ||
        current.fact_check.checked_at !== row.review.fact_check?.checked_at) changed = true;
  }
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
        {data && <p className="ranking-sample" aria-live="polite">{count} {sample} {unit}{(total ?? shown.length) !== 1 && 's'}</p>}
        <button className="icon-button" aria-label="Refresh saved rankings" title="Refresh saved rankings" onClick={() => void load(true)} disabled={loading}><RefreshCw size={18} aria-hidden="true" className={loading ? 'spin' : ''} /></button>
      {availableTags.length > 0 ? <details key={tab} className="ranking-method rank-list-options">
        <summary>{tag ?? (canJump ? 'Filter & jump' : 'Filter')}</summary>
        <div className="rank-options-body">
          <div className="editorial-tags rank-tag-filters" role="group" aria-label="Editorial tags">
            {availableTags.map(({value, count}) =>
              <button key={value} aria-pressed={tag === value} onClick={() => select(tab, tag === value ? null : value)}>
                {value} <span>{count}</span>
              </button>)}
          </div>
          {rankJump}
        </div>
      </details> : canJump && <div className="rank-options-body">{rankJump}</div>}
      {data && <details className="ranking-method">
        <summary aria-label="Method and coverage">Method</summary>
        {tiesPresent && !/\bties\b/i.test(data.methodology[tab]) && <p>Ties use {tab === 'untruthful' ? 'higher harm' : 'higher factuality risk'}, then newest {tab === 'commenters' ? 'reply' : 'post'} ID.</p>}
        {coverage && <dl className="ranking-coverage" aria-label="Review coverage">
          <div><dt>Posts reviewed</dt><dd><strong>{countFormat.format(coverage.posts_reviewed)}</strong> <small>of {countFormat.format(coverage.posts_observed)} observed</small></dd></div>
          <div><dt>Comments reviewed</dt><dd><strong>{countFormat.format(coverage.comments_reviewed)}</strong> <small>of {countFormat.format(coverage.comments_observed)} observed</small></dd></div>
          <div><dt>Qualifying accounts</dt><dd><strong>{countFormat.format(coverage.harmful_commenters)}</strong></dd></div>
        </dl>}
        <p>Up to 20 per category. {data.methodology[tab] || defaultMethod[tab]}</p>
        {data.scope && <p>{data.scope}</p>}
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
      {error && <div className="feed-error" role="alert"><Info aria-hidden="true" size={22} /><h2>Rankings unavailable</h2>{data && <p>Showing saved rankings.</p>}<button className="secondary-button" onClick={() => void load(true)}>Try again</button></div>}
      {changed && <p className="ranking-count" role="status">A review changed. Refresh to update the rankings.</p>}
      {shown.map(row => <RankedCard key={`${tab}-${row.item.id}`} row={row} entry={currentEntries.get(row.item.id)} category={tab}
        onOpen={section => onDetails(row.item, row.parent || undefined, {entry: row, category: tab, tags: labels.get(row.item.id), tieBreak: ties.get(row.item.id)}, section)} />)}
      {tag && data && rows.length > 0 && shown.length === 0 && <div className="empty-feed"><p>No ranked posts match {tag}.</p><button className="secondary-button" onClick={() => select(tab)}>Clear tag</button></div>}
      {!loading && !error && data && rows.length === 0 && <div className="empty-feed"><BookOpen aria-hidden="true" size={30} />
        <h2>{tab === 'untruthful' ? 'No qualifying claims' : tab === 'commenters' ? 'No qualifying replies' : 'No qualifying posts'}</h2>
      </div>}
    </div>
  </section>;
}
