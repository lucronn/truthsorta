import { useEffect, useRef, useState } from 'react';
import { BookOpen, Info, LoaderCircle, RefreshCw, Trophy } from 'lucide-react';
import { editorialTags, postTags, type EditorialTag } from './Editorial';
import { RankedCard, stamp } from './RankedCard';
import { fetchRankings, reviewKey, reviews } from './api';
import type { ArchiveCallback, Post, Rankings, ReviewEntry } from './types';

type Tab = 'untruthful' | 'harmful' | 'commenters';
const titles = { untruthful: 'The receipts disagree', harmful: 'Most harmful posts', commenters: 'Most harmful comments' };
const subtitles = { untruthful: 'From sorta true to contradicted by the record, ranked by what the evidence puts at stake.', harmful: 'Posts ranked by their combined harm score.', commenters: 'Each account is represented by its highest-scoring reviewed comment.' };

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
  const rows = data ? tab === 'untruthful' ? data.untruthful_posts : tab === 'harmful' ? data.harmful_posts : data.commenters : [];
  const labels = new Map(rows.map(row => [row.item.id, tab === 'commenters' ? [] : postTags(row.item, callbacks?.[row.item.id])]));
  const available = editorialTags.filter(value => rows.some(row => labels.get(row.item.id)?.includes(value)));
  const selectedTag = tag && available.includes(tag) ? tag : null;
  const shown = selectedTag ? rows.filter(row => labels.get(row.item.id)?.includes(selectedTag)) : rows;
  const coverage = data?.coverage;
  const changed = rows.some(row => { const current = entries.get(reviewKey(row.item, row.parent || undefined))?.result; return current?.fact_check && (current.harm?.score !== row.review.harm?.score || current.fact_check.checked_at !== row.review.fact_check?.checked_at); });
  return <section className="rankings-view" aria-label="Hall of Claims rankings">
    <div className="rankings-hero"><div className="ranking-kicker"><Trophy size={16} /> THE REVIEWED RECORD</div><h2>The receipts are on file</h2><p>Up to 20 entries per category, drawn from the posts and replies we’ve reviewed. Every ranking comes with its evidence.</p></div>
    <div className="ranking-tabs" role="tablist" aria-label="Ranking category">{(['untruthful', 'harmful', 'commenters'] as const).map(value => <button key={value} id={`ranking-tab-${value}`} role="tab" aria-selected={value === tab} aria-controls="ranking-results" tabIndex={value === tab ? 0 : -1} onClick={() => selectTab(value)} onKeyDown={event => {
      const tabs: Tab[] = ['untruthful', 'harmful', 'commenters']; let next: Tab | undefined;
      if (event.key === 'ArrowRight') next = tabs[(tabs.indexOf(value) + 1) % 3];
      if (event.key === 'ArrowLeft') next = tabs[(tabs.indexOf(value) + 2) % 3];
      if (event.key === 'Home') next = tabs[0]; if (event.key === 'End') next = tabs[2];
      if (next) { event.preventDefault(); selectTab(next); document.getElementById(`ranking-tab-${next}`)?.focus(); }
    }}>{value === 'untruthful' ? 'Fact-ish' : value === 'harmful' ? 'Harmful posts' : 'Commenters'}</button>)}</div>
    <div id="ranking-results" role="tabpanel" aria-labelledby={`ranking-tab-${tab}`}>
      <div className="ranking-section-heading"><div><h3>{titles[tab]}</h3><p>{subtitles[tab]}</p></div><button className="icon-button" aria-label="Refresh saved rankings" title="Refresh saved rankings; no new scoring" onClick={load} disabled={loading}><RefreshCw size={18} className={loading ? 'spin' : ''} /></button></div>
      {coverage && <div className="ranking-coverage"><div><strong>{coverage.posts_reviewed}<small>/{coverage.posts_observed}</small></strong><span>posts reviewed</span></div><div><strong>{coverage.comments_reviewed}<small>/{coverage.comments_observed}</small></strong><span>comments reviewed</span></div><div><strong>{coverage.harmful_commenters}</strong><span>qualifying accounts</span></div></div>}
      {data && <details className="ranking-method"><summary><Info size={14} />How the receipts were counted</summary><p>{data.methodology[tab]}</p><p>{data.scope}</p>{tab === 'commenters' && <p>Each entry is based on the displayed comment; other posts by that account may not have been reviewed.</p>}<p>{coverage?.oldest_post && coverage?.newest_post ? `Observed posts: ${stamp(coverage.oldest_post)} – ${stamp(coverage.newest_post)}. ` : ''}{coverage?.excluded_reviews || 0} reviews excluded because they are missing, changed, or unusable. An unverified claim is not treated as false.</p></details>}
      {loading && !data && <div className="rankings-loading" role="status"><LoaderCircle size={22} className="spin" /><span>Opening the Hall of Claims…</span></div>}
      {error && <div className="feed-error" role="alert"><Info size={22} /><h3>The Hall of Claims couldn’t be loaded.</h3><p>{data ? 'Showing the last loaded list.' : 'Your saved reviews are still kept.'}</p><button className="secondary-button" onClick={load}>Try again</button></div>}
      {!!available.length && <div className="editorial-tags rank-tag-filters" role="group" aria-label="Editorial tags">
        <button aria-pressed={!selectedTag} onClick={() => setTag(null)}>All tags</button>
        {available.map(value => <button key={value} aria-pressed={selectedTag === value} onClick={() => setTag(value)}>{value}</button>)}
      </div>}
      {data && <p className="ranking-count" aria-live="polite">{selectedTag ? `Showing ${shown.length} of ${rows.length} ranked posts · ${selectedTag}` : `Showing ${rows.length} of up to 20 ${tab === 'commenters' ? 'accounts' : 'posts'} · ${rows.length < 20 ? 'Only qualifying saved reviews appear' : 'Highest-ranked saved reviews'}`}</p>}
      {changed && <p className="ranking-count" role="status">Refresh the rankings to include the updated review in the scores and ordering.</p>}
      {shown.map(row => <RankedCard key={`${tab}-${row.item.id}`} row={row} tags={labels.get(row.item.id)} factualityTab={tab === 'untruthful'} onOpen={() => onDetails(row.item, row.parent || undefined)} />)}
      {!loading && !error && data && rows.length === 0 && <div className="empty-feed"><BookOpen size={30} /><h3>No qualifying {tab === 'commenters' ? 'comments' : 'posts'} yet.</h3><p>{tab === 'untruthful' ? 'This list requires sourced disputed or mixed claims. Missing evidence does not count as falsehood.' : tab === 'commenters' ? 'Accounts appear here when a completed review identifies harm in a substantive comment from the first 100 replies.' : 'No completed Trump post review has identified harm in the saved sample.'}</p></div>}
      {data && <p className="rankings-updated">Saved results · updated {new Date(data.generated_at).toLocaleTimeString(undefined, {hour: 'numeric', minute: '2-digit'})}</p>}
    </div>
  </section>;
}
