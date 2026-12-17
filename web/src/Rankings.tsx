import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowDown, BookOpen, ChevronDown, Info, LoaderCircle, RefreshCw } from 'lucide-react';
import { editorialTags, postTags, type EditorialTag } from './Editorial';
import { RankedCard } from './RankedCard';
import { postDate } from './text';
import type { ReviewTarget } from './readerLinks';
import { APIError, fetchRankedCommenters, fetchRankings, reviewKey, reviews } from './api';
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

function tieBreakers(rows: RankingEntry[], tab: Tab) {
  // Equal scores are adjacent in the server's ordering, including at page boundaries.
  const ties = new Map<string, RankingContext['tieBreak']>();
  for (let i = 1; i < rows.length; i++) {
    const current = rows[i], previous = rows[i - 1];
    const sameHarm = current.review.harm?.score === previous.review.harm?.score;
    const sameRisk = current.factuality_points === previous.factuality_points;
    if (tab === 'untruthful' ? !sameRisk : !sameHarm) continue;
    const reason = sameHarm && sameRisk ? 'id' : tab === 'untruthful' ? 'harm' : 'factuality';
    if (ties.get(previous.item.id) !== 'id') ties.set(previous.item.id, reason);
    ties.set(current.item.id, reason);
  }
  return ties;
}

export function RankingsView({ data, onData, entries, callbacks, onDetails, hash, onNavigate }: {
  data: Rankings | null; onData: (rankings: Rankings) => void;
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
  const [loading, setLoading] = useState(!data);
  const [error, setError] = useState(false);
  const [paging, setPaging] = useState<'idle' | 'loading' | 'failed' | 'changed'>('idle');
  const nextFocus = useRef<string | null>(null);
  const mounted = useRef(false);
  const inFlight = useRef(false);
  async function load(refresh = false) {
    if (inFlight.current) return;
    inFlight.current = true; setLoading(true); setError(false);
    try {
      const result = await fetchRankings(refresh);
      if (!mounted.current) return;
      [...result.untruthful_posts, ...result.harmful_posts, ...result.commenters].forEach(row => reviews.seed(row.item, row.parent || undefined, row.review));
      setPaging('idle');
      onData(result);
    } catch { if (mounted.current) setError(true); }
    finally { inFlight.current = false; if (mounted.current) setLoading(false); }
  }
  async function moreCommenters() {
    if (!data?.commenters_next_cursor || inFlight.current) return;
    inFlight.current = true;
    setPaging('loading');
    try {
      const page = await fetchRankedCommenters(data.commenters_next_cursor);
      if (!mounted.current) return;
      for (const row of page.items) reviews.seed(row.item, row.parent || undefined, row.review);
      nextFocus.current = page.items[0]?.item.id ?? null;
      onData({...data, commenters: [...data.commenters, ...page.items], commenters_next_cursor: page.next_cursor});
      setPaging('idle');
    } catch (failure) {
      if (mounted.current) setPaging(failure instanceof APIError && failure.code === 'rankings_changed' ? 'changed' : 'failed');
    } finally {
      inFlight.current = false;
    }
  }
  useEffect(() => {
    mounted.current = true;
    if (!data) void load();
    return () => { mounted.current = false; };
  }, []);
  useLayoutEffect(() => {
    const id = nextFocus.current;
    nextFocus.current = null;
    if (id && tab === 'commenters') document.getElementById('ranked-item-' + id)?.focus({preventScroll: true});
  }, [data, tab]);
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
  const sampleText = `${count} ${sample} ${unit}${(total ?? shown.length) === 1 ? '' : 's'}`;
  const ties = tieBreakers(rows, tab);
  const tiesPresent = shown.some(row => ties.get(row.item.id));
  const availableTags = !data || tab === 'commenters' ? [] : editorialTags.map(value => ({
    value, count: rows.filter(row => labels.get(row.item.id)?.includes(value)).length,
  })).filter(({value, count}) => count > 0 || value === tag);
  const canJump = shown.length >= 6;
  const rankJump = canJump && <label className="rank-jump"><select aria-label="Jump to rank" value="" onChange={event => {
    const card = document.getElementById(`ranked-item-${event.target.value}`);
    card?.focus({preventScroll: true});
    card?.scrollIntoView({block: 'start'});
  }}>
    <option value="" disabled>Jump to rank</option>
    {shown.map(row => <option key={row.item.id} value={row.item.id}>#{row.rank}</option>)}
  </select><ChevronDown size={14} aria-hidden="true" /></label>;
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
        {data && <p className="ranking-sample" aria-live="polite">
          <span>{sampleText}</span><span aria-hidden="true">{count}</span>
        </p>}
        <button className="icon-button" aria-label="Refresh saved rankings" title="Refresh saved rankings" onClick={() => void load(true)} disabled={loading || paging === 'loading'}><RefreshCw size={18} aria-hidden="true" className={loading ? 'spin' : ''} /></button>
      {availableTags.length > 0 ? <details key={tab} className="ranking-method rank-list-options">
        <summary>{tag ?? (canJump ? 'Filter & jump' : 'Filter')}<ChevronDown size={14} aria-hidden="true" /></summary>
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
        <summary aria-label="Method and coverage">Method<ChevronDown size={14} aria-hidden="true" /></summary>
        {tiesPresent && !/\bties\b/i.test(data.methodology[tab]) && <p>Ties use {tab === 'untruthful' ? 'higher harm' : 'higher factuality risk'}, then newest {tab === 'commenters' ? 'reply' : 'post'} ID.</p>}
        {coverage && <dl className="ranking-coverage" aria-label="Review coverage">
          <div><dt>Posts reviewed</dt><dd><strong>{countFormat.format(coverage.posts_reviewed)}</strong> <small>of {countFormat.format(coverage.posts_observed)} observed</small></dd></div>
          <div><dt>Comments reviewed</dt><dd><strong>{countFormat.format(coverage.comments_reviewed)}</strong> <small>of {countFormat.format(coverage.comments_observed)} observed</small></dd></div>
          <div><dt>Qualifying accounts</dt><dd><strong>{countFormat.format(coverage.harmful_commenters)}</strong></dd></div>
        </dl>}
        <p>{tab !== 'commenters' && 'Top 20 posts. '}{data.methodology[tab] || defaultMethod[tab]}</p>
        {data.scope && <p>{data.scope}</p>}
        {tab === 'commenters' && <dl className="rank-badge-key" aria-label="Latin badge glossary">
          {Object.values(commenterBadges).map(badge => <div key={badge.name}>
            <dt><span lang="la">{badge.name}</span> ({badge.translation})</dt>
            <dd>{badge.glossary}</dd>
          </div>)}
        </dl>}
        {coverage?.oldest_post && coverage?.newest_post && <p>Posts observed from {postDate(coverage.oldest_post)} to {postDate(coverage.newest_post)}.</p>}
        <p>Updated <time dateTime={data.generated_at}>{new Date(data.generated_at).toLocaleString(undefined, {dateStyle: 'medium', timeStyle: 'short'})}</time></p>
      </details>}
      </div>
      {loading && !data && <div className="rankings-loading" role="status"><LoaderCircle aria-hidden="true" size={22} className="spin" /><span>Loading rankings…</span></div>}
      {error && <div className="feed-error" role="alert"><Info aria-hidden="true" size={22} /><h2>Rankings unavailable</h2>{data && <p>Showing saved rankings.</p>}<button className="secondary-button" onClick={() => void load(true)}>Try again</button></div>}
      {changed && <p className="ranking-count" role="status">A review changed. Refresh to update the rankings.</p>}
      {shown.map(row => <RankedCard key={`${tab}-${row.item.id}`} row={row} entry={currentEntries.get(row.item.id)} category={tab}
        onOpen={section => onDetails(row.item, row.parent || undefined, {entry: row, category: tab, tags: labels.get(row.item.id), tieBreak: ties.get(row.item.id)}, section)} />)}
      {tab === 'commenters' && data?.commenters_next_cursor && (
        paging === 'failed' || paging === 'changed' ? <div className="thread-error" role="alert">
          {paging === 'changed' ? 'The rankings changed.' : 'Couldn’t load more commenters.'}
          <button className="text-button" disabled={loading} onClick={() => paging === 'changed' ? load(true) : moreCommenters()}>
            {paging === 'changed' ? 'Refresh rankings' : 'Try again'}
          </button>
        </div> : <button className="load-more" disabled={loading || paging === 'loading'} onClick={moreCommenters}>
          {paging === 'loading' ? <LoaderCircle aria-hidden="true" size={18} className="spin" /> : <ArrowDown aria-hidden="true" size={17} />}
          Load more commenters
        </button>
      )}
      {tag && data && rows.length > 0 && shown.length === 0 && <div className="empty-feed"><p>No ranked posts match {tag}.</p><button className="secondary-button" onClick={() => select(tab)}>Clear tag</button></div>}
      {!loading && !error && data && rows.length === 0 && <div className="empty-feed"><BookOpen aria-hidden="true" size={30} />
        <h2>{tab === 'untruthful' ? 'No qualifying claims' : tab === 'commenters' ? 'No qualifying replies' : 'No qualifying posts'}</h2>
      </div>}
    </div>
  </section>;
}
