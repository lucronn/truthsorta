import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, BookOpen, ChevronRight, Info, LoaderCircle, RefreshCw, Trophy } from 'lucide-react';
import { Assessment } from './Assessment';
import { Avatar, Media, TextContent, Verified } from './PostContent';
import { fetchRankings, reviewKey, reviews, safeUrl } from './api';
import type { Post, RankingEntry, Rankings, ReviewEntry } from './types';

type Tab = 'untruthful' | 'harmful' | 'commenters';
const titles = { untruthful: 'Claims at odds with the record', harmful: 'Most harmful posts', commenters: 'Most harmful comments' };
const subtitles = { untruthful: 'Disputed and mixed claims qualify when the evidence has something to say about them.', harmful: 'Posts ranked by their combined harm score.', commenters: 'Each account is represented by its highest-scoring reviewed comment.' };
const stamp = (date: string) => new Date(date).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

export function RankingsView({ entries, onDetails }: { entries: Map<string, ReviewEntry>; onDetails: (item: Post, parent?: Post) => void }) {
  const [tab, setTab] = useState<Tab>('untruthful');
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
  const coverage = data?.coverage;
  const changed = rows.some(row => { const current = entries.get(reviewKey(row.item, row.parent || undefined))?.result; return current?.fact_check && (current.harm?.score !== row.review.harm?.score || current.fact_check.checked_at !== row.review.fact_check?.checked_at); });
  return <section className="rankings-view" aria-label="Hall of Claims rankings">
    <div className="rankings-hero"><div className="ranking-kicker"><Trophy size={16} /> THE REVIEWED RECORD</div><h2>The receipts are on file</h2><p>Up to 20 entries per category, drawn from the posts and replies we’ve reviewed. Every ranking comes with its evidence.</p></div>
    <div className="ranking-tabs" role="tablist" aria-label="Ranking category">{(['untruthful', 'harmful', 'commenters'] as const).map(value => <button key={value} id={`ranking-tab-${value}`} role="tab" aria-selected={value === tab} aria-controls="ranking-results" tabIndex={value === tab ? 0 : -1} onClick={() => setTab(value)} onKeyDown={event => {
      const tabs: Tab[] = ['untruthful', 'harmful', 'commenters']; let next: Tab | undefined;
      if (event.key === 'ArrowRight') next = tabs[(tabs.indexOf(value) + 1) % 3];
      if (event.key === 'ArrowLeft') next = tabs[(tabs.indexOf(value) + 2) % 3];
      if (event.key === 'Home') next = tabs[0]; if (event.key === 'End') next = tabs[2];
      if (next) { event.preventDefault(); setTab(next); document.getElementById(`ranking-tab-${next}`)?.focus(); }
    }}>{value === 'untruthful' ? 'Factuality' : value === 'harmful' ? 'Harmful posts' : 'Commenters'}</button>)}</div>
    <div id="ranking-results" role="tabpanel" aria-labelledby={`ranking-tab-${tab}`}>
      <div className="ranking-section-heading"><div><h3>{titles[tab]}</h3><p>{subtitles[tab]}</p></div><button className="icon-button" aria-label="Refresh saved rankings" title="Refresh saved rankings; no new scoring" onClick={load} disabled={loading}><RefreshCw size={18} className={loading ? 'spin' : ''} /></button></div>
      {coverage && <div className="ranking-coverage"><div><strong>{coverage.posts_reviewed}<small>/{coverage.posts_observed}</small></strong><span>posts reviewed</span></div><div><strong>{coverage.comments_reviewed}<small>/{coverage.comments_observed}</small></strong><span>comments reviewed</span></div><div><strong>{coverage.harmful_commenters}</strong><span>qualifying accounts</span></div></div>}
      {data && <details className="ranking-method"><summary><Info size={14} />How the receipts were counted</summary><p>{data.methodology[tab]}</p><p>{data.scope}</p>{tab === 'commenters' && <p>Each entry is based on the displayed comment; other posts by that account may not have been reviewed.</p>}<p>{coverage?.oldest_post && coverage?.newest_post ? `Observed posts: ${stamp(coverage.oldest_post)} – ${stamp(coverage.newest_post)}. ` : ''}{coverage?.excluded_reviews || 0} reviews excluded because they are missing, changed, or unusable. An unverified claim is not treated as false.</p></details>}
      {loading && !data && <div className="rankings-loading" role="status"><LoaderCircle size={22} className="spin" /><span>Opening the Hall of Claims…</span></div>}
      {error && <div className="feed-error" role="alert"><Info size={22} /><h3>The Hall of Claims couldn’t be loaded.</h3><p>{data ? 'Showing the last loaded list.' : 'Your saved reviews are still kept.'}</p><button className="secondary-button" onClick={load}>Try again</button></div>}
      {data && <p className="ranking-count" aria-live="polite">Showing {rows.length} of up to 20 {tab === 'commenters' ? 'accounts' : 'posts'} · {rows.length < 20 ? 'Only qualifying saved reviews appear' : 'Highest-ranked saved reviews'}</p>}
      {changed && <p className="ranking-count" role="status">Refresh the rankings to include the updated review in the scores and ordering.</p>}
      {rows.map(row => <RankedCard key={`${tab}-${row.item.id}`} row={row} tab={tab} entry={{status: 'done', result: row.review}} onOpen={() => onDetails(row.item, row.parent || undefined)} />)}
      {!loading && !error && data && rows.length === 0 && <div className="empty-feed"><BookOpen size={30} /><h3>No qualifying {tab === 'commenters' ? 'comments' : 'posts'} yet.</h3><p>{tab === 'untruthful' ? 'This list requires sourced disputed or mixed claims. Missing evidence does not count as falsehood.' : tab === 'commenters' ? 'Accounts appear here when a completed review identifies harm in a substantive comment from the first 100 replies.' : 'No completed Trump post review has identified harm in the saved sample.'}</p></div>}
      {data && <p className="rankings-updated">Saved results · updated {new Date(data.generated_at).toLocaleTimeString(undefined, {hour: 'numeric', minute: '2-digit'})}</p>}
    </div>
  </section>;
}

function RankedCard({ row, tab, entry, onOpen }: { row: RankingEntry; tab: Tab; entry: ReviewEntry; onOpen: () => void }) {
  const { item } = row;
  const fact = row.review.fact_check;
  const acct = item.account.acct || item.account.username || 'unknown';
  const source = safeUrl(item.url) || `https://truthsocial.com/@${encodeURIComponent(acct)}/posts/${item.id}`;
  return <article className="ranked-card" data-testid="ranked-card">
    <div className="ranked-card-top"><span className="rank-number" aria-label={`Rank ${row.rank}`}>{String(row.rank).padStart(2, '0')}</span><span className="ranking-metric">{tab === 'untruthful' ? <><b>{row.factuality_points}<small>/60</small></b> factuality risk</> : <><b>{row.review.harm?.score}<small>/100</small></b> combined harm</>}</span></div>
    <div className="ranked-author"><Avatar account={item.account} /><div><div><strong>{item.account.display_name || acct}</strong>{item.account.verified && <Verified />}</div><a href={`https://truthsocial.com/@${encodeURIComponent(acct)}`} target="_blank" rel="noreferrer">@{acct}</a></div>{item.created_at && <time dateTime={item.created_at}>{stamp(item.created_at)}</time>}</div>
    <TextContent text={item.content_text} entry={entry} author={acct} /><Media post={item} />
    {tab === 'commenters' && <p className="rank-comment-context">Reply to @realDonaldTrump · {row.harmful_comments} harmful {row.harmful_comments === 1 ? 'comment' : 'comments'} in the reviewed sample{!row.avatar_available ? ' · Profile photo not saved' : ''}</p>}
    <Assessment item={item} entry={entry} onOpen={onOpen} />
    {fact && <><div className="rank-claim-counts">{row.disputed_claims > 0 && <span className="verdict-disputed">{row.disputed_claims} disputed</span>}{row.mixed_claims > 0 && <span className="verdict-mixed">{row.mixed_claims} mixed</span>}{row.unverified_claims > 0 && <span className="verdict-unverifiable">{row.unverified_claims} not verified</span>}</div><details className="rank-reason explanation-panel"><summary>Why it made the list</summary><p>{tab === 'untruthful' ? fact.explanation : fact.content_harm.rationale}</p></details></>}
    <div className="rank-card-footer"><button className="text-button" onClick={onOpen}>Read the review & sources<ChevronRight size={15} /></button><a href={source} target="_blank" rel="noreferrer">Original {tab === 'commenters' ? 'comment' : 'post'}<ArrowUpRight size={14} /></a></div>
  </article>;
}
