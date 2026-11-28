import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ArrowDown, ArrowUpRight, Bookmark, BookOpen, Check, ChevronDown, ChevronRight, Heart, Home, Image as ImageIcon, Info, LoaderCircle, MessageCircle, MoreHorizontal, RefreshCw, Repeat2, Search, Share2, ShieldCheck, SlidersHorizontal, Trophy, UserRound, X } from 'lucide-react';
import { Assessment, Meter, ReviewDialog } from './Assessment';
import { fetchFeed, fetchThread, reviewKey, reviews, safeUrl } from './api';
import { useModal } from './useModal';
import { Avatar, Verified, TextContent, Media } from './PostContent';
import { RankingsView } from './Rankings';
import { routineReply, showsHarm } from './commentFilter';
import type { Post, ReviewEntry, Thread } from './types';

function count(n?: number) { return n == null ? '—' : Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 }).format(n); }
function date(value?: string) {
  if (!value || !Number.isFinite(new Date(value).getTime())) return '';
  const age = Date.now() - new Date(value).getTime();
  if (age >= 0 && age < 60_000) return 'now';
  if (age >= 0 && age < 3_600_000) return `${Math.floor(age / 60_000)}m`;
  if (age >= 0 && age < 86_400_000) return `${Math.floor(age / 3_600_000)}h`;
  return new Date(value).toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(new Date(value).getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) });
}

function PostCard({ post, entries, saved, onSave, onDetails }: { post: Post; entries: Map<string, ReviewEntry>; saved: boolean; onSave: () => void; onDetails: (item: Post, parent?: Post) => void }) {
  const [open, setOpen] = useState(false);
  const [thread, setThread] = useState<Thread | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [visible, setVisible] = useState(10);
  const [copied, setCopied] = useState(false);
  const threadPending = useRef(false);
  const entry = entries.get(reviewKey(post));
  const source = safeUrl(post.url) || `https://truthsocial.com/@realDonaldTrump/posts/${post.id}`;
  async function loadThread() {
    setOpen(true);
    if (thread || threadPending.current) return;
    threadPending.current = true; setLoading(true); setError(false);
    try {
      const response = await fetchThread(post.id);
      // Apply the bound defensively even if an older relay ignores it.
      const seen = new Set<string>();
      response.comments = response.comments.filter(item => !seen.has(item.id) && !!seen.add(item.id)).slice(0, 100);
      const selected = response.comments.filter(item => !routineReply(item));
      response.comments_skipped = (response.comments_skipped || 0) + response.comments.length - selected.length;
      response.comments = selected;
      setThread(response);
      response.comments.forEach(comment => reviews.enqueue(comment, post));
    } catch { setError(true); }
    finally { threadPending.current = false; setLoading(false); }
  }
  async function share() {
    try { await navigator.clipboard.writeText(source); setCopied(true); setTimeout(() => setCopied(false), 2000); }
    catch { window.open(source, '_blank', 'noopener,noreferrer'); }
  }
  const replies = (thread?.comments || []).map(comment => ({comment, review: entries.get(reviewKey(comment, post))}));
  const complete = replies.filter(reply => reply.review?.status === 'done').length;
  const failed = replies.filter(reply => reply.review?.status === 'error');
  const harmful = replies.filter(reply => showsHarm(reply.review)).sort(
    (a, b) => (b.review?.result?.harm?.score || 0) - (a.review?.result?.harm?.score || 0),
  );
  const hidden = replies.filter(reply => reply.review?.status === 'done' && !showsHarm(reply.review)).length;
  const pending = replies.length - complete - failed.length;
  return <article className="post-card" data-testid="post-card" id={`post-${post.id}`}>
    <div className="post-header"><Avatar account={post.account} /><div className="post-author"><div><strong>{post.account.display_name || 'Donald J. Trump'}</strong>{post.account.verified && <Verified />}<time title={post.created_at}>{date(post.created_at)}</time></div><a href="https://truthsocial.com/@realDonaldTrump" target="_blank" rel="noreferrer">@{post.account.acct || 'realDonaldTrump'}</a></div><a className="icon-button post-more" href={source} target="_blank" rel="noreferrer" aria-label="View original post"><MoreHorizontal size={22} /></a></div>
    <TextContent text={post.content_text} entry={entry} author={post.account.acct || post.account.username} /><Media post={post} />
    <div className="post-actions">
      <button className={open ? 'active-action' : ''} onClick={() => open ? setOpen(false) : loadThread()} aria-expanded={open} aria-label={open ? 'Hide comments' : 'Show first 100 comments'}><MessageCircle size={19} /><span>{count(post.replies_count)}</span></button>
      <span title="ReTruths on Truth Social"><Repeat2 size={19} />{count(post.reblogs_count)}</span>
      <span title="Likes on Truth Social"><Heart size={19} />{count(post.favourites_count)}</span>
      <button onClick={onSave} className={saved ? 'saved' : ''} aria-pressed={saved} aria-label={saved ? 'Remove bookmark' : 'Bookmark post'}><Bookmark size={18} fill={saved ? 'currentColor' : 'none'} /></button>
      <button onClick={share} aria-label="Copy post link">{copied ? <Check size={18} /> : <Share2 size={18} />}</button>
    </div>
    <Assessment item={post} entry={entry} onOpen={() => onDetails(post)} />
    {entry?.result?.fact_check && <button className="brief-line" onClick={() => onDetails(post)}><span className="brief-mark">In brief</span><span>{entry.result.fact_check.summary}</span><ChevronRight size={14} /></button>}
    {open && <section className="thread" aria-label="Comments" data-testid="thread">
      <div className="thread-heading"><div><h3>Comments with identified harm <span>{harmful.length}</span></h3><p>From the first 100 · Highest harm first</p></div><button className="icon-button" onClick={() => setOpen(false)} aria-label="Collapse comments"><ChevronDown size={19} className="rotate" /></button></div>
      {loading && <div className="thread-loading"><LoaderCircle size={18} className="spin" />Loading comments…</div>}
      {error && <div className="thread-error">Comments couldn’t be loaded.<button className="text-button" onClick={loadThread}>Try again</button></div>}
      {thread && <>
        {!thread.comments_coverage.complete && thread.comments_coverage.stop_reason !== 'comment_limit' && <div className="partial-notice"><Info size={15} />Only part of this thread is available ({thread.comments_fetched} comments retrieved).</div>}
        {thread.comments.length > 0 && <div className="review-progress"><span><span className={complete + failed.length < thread.comments.length ? 'status-dot pulsing' : 'status-dot'} />{complete} of {thread.comments.length} reviews complete</span><span>{failed.length ? `${failed.length} unavailable` : 'Saved as they finish'}</span></div>}
        <div className="comment-selection-note">{thread.comments_fetched} retrieved · {thread.comments_skipped} routine replies skipped · {hidden} without identified harm</div>
        {failed.length > 0 && <div className="thread-error">{failed.length} {failed.length === 1 ? 'review unavailable; this comment has' : 'reviews unavailable; these comments have'} not been classified.<button className="text-button" onClick={() => failed.forEach(({comment}) => reviews.enqueue(comment, post, true))}>Retry unavailable reviews</button></div>}
        {!harmful.length && <div className="empty-comments">{pending > 0 ? 'Comments with identified harm will appear as their reviews finish.' : failed.length > 0 ? 'No completed review has identified harm yet.' : !thread.comments_fetched ? thread.comments_coverage.complete ? 'No comments yet.' : 'No comments could be retrieved.' : 'No harmful comments identified in the reviewed comments.'}</div>}
        {harmful.slice(0, visible).map(({comment, review}) => <Comment key={comment.id} item={comment} entry={review} onOpen={() => onDetails(comment, post)} />)}
        {visible < harmful.length && <button className="more-comments" onClick={() => setVisible(v => Math.min(v + 20, 100))}>Show {Math.min(20, harmful.length - visible)} more comments<ChevronDown size={16} /></button>}
      </>}
    </section>}
  </article>;
}
function Comment({ item, entry, onOpen }: { item: Post; entry?: ReviewEntry; onOpen: () => void }) {
  return <article className="comment" data-testid="comment"><Avatar account={item.account} size="small" /><div className="comment-body"><div className="comment-author"><strong>{item.account.display_name || item.account.acct || 'Truth user'}</strong>{item.account.verified && <Verified />}<time>{date(item.created_at)}</time></div><div className="comment-handle">@{item.account.acct || item.account.username || 'unknown'}</div><TextContent text={item.content_text} entry={entry} author={item.account.acct || item.account.username} /><Media post={item} /><Assessment item={item} entry={entry} onOpen={onOpen} compact />{entry?.result?.fact_check && <button className="comment-brief" onClick={onOpen}>{entry.result.fact_check.summary}</button>}</div></article>;
}
function Skeleton() { return <div className="post-skeleton" aria-label="Loading posts"><div><i /><span /></div><b /><b /><b className="short" /><section /></div>; }
function loadSaved(): Record<string, Post> { try { const value = JSON.parse(localStorage.getItem('truth-reader-bookmarks') || '{}'); return Object.fromEntries(Object.entries(value).filter(([, p]) => typeof p === 'object' && p && 'id' in p && 'account' in p && 'content_text' in p)) as Record<string, Post>; } catch { return {}; } }

type ReaderPage = 'feed' | 'saved' | 'rankings';
function pageFromHash(): ReaderPage {
  const hash = window.location.hash;
  if (hash === '#hall-of-claims' || hash === '#top20') return 'rankings';
  return hash === '#saved' ? 'saved' : 'feed';
}

export default function App() {
  const [posts, setPosts] = useState<Post[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(() => pageFromHash() !== 'rankings');
  const [error, setError] = useState(false);
  const [stale, setStale] = useState(false);
  const [page, setPage] = useState<ReaderPage>(pageFromHash);
  const [tab, setTab] = useState<'all' | 'media'>('all');
  const [query, setQuery] = useState('');
  const [saved, setSaved] = useState<Record<string, Post>>(loadSaved);
  const [details, setDetails] = useState<{ item: Post; parent?: Post } | null>(null);
  const [about, setAbout] = useState(false);
  const [updated, setUpdated] = useState<Date | null>(null);
  const entries = useSyncExternalStore(reviews.subscribe, reviews.snapshot);
  const initial = useRef(false);
  const loadingRef = useRef(false);
  const searchRef = useRef<HTMLInputElement>(null);
  async function load(reset = false) {
    if (loadingRef.current) return;
    loadingRef.current = true; setLoading(true); setError(false);
    try {
      const response = await fetchFeed(reset ? undefined : cursor || undefined);
      const valid = response.posts.filter(post => !post.account.acct || post.account.acct.toLowerCase() === 'realdonaldtrump');
      setPosts(previous => { const map = new Map((reset ? [] : previous).map(p => [p.id, p])); valid.forEach(p => map.set(p.id, p)); return [...map.values()]; });
      setCursor(response.next_cursor); setUpdated(new Date());
      setStale(previous => !!response.stale || (!reset && previous));
      valid.forEach(post => reviews.enqueue(post));
    } catch { setError(true); }
    finally { loadingRef.current = false; setLoading(false); }
  }
  useEffect(() => { if (page !== 'rankings' && !initial.current) { initial.current = true; void load(true); } }, [page]);
  useEffect(() => { const changed = () => setPage(pageFromHash()); window.addEventListener('hashchange', changed); return () => window.removeEventListener('hashchange', changed); }, []);
  useEffect(() => { try { localStorage.setItem('truth-reader-bookmarks', JSON.stringify(saved)); } catch { /* Reading still works without browser storage. */ } }, [saved]);
  useEffect(() => { if (page === 'saved') Object.values(saved).forEach(post => reviews.enqueue(post)); }, [page, saved]);
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (event.key === '/' && !(event.target instanceof HTMLInputElement) && !(event.target instanceof HTMLTextAreaElement) && !document.querySelector('dialog[open]')) {
        event.preventDefault(); searchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, []);
  function toggleSave(post: Post) { setSaved(previous => { const next = { ...previous }; if (next[post.id]) delete next[post.id]; else next[post.id] = post; return next; }); }
  function navigate(next: ReaderPage) { setPage(next); window.location.hash = next === 'rankings' ? 'hall-of-claims' : next === 'saved' ? 'saved' : 'home'; setQuery(''); window.scrollTo({ top: 0, behavior: 'smooth' }); }
  function focusSearch() { if (page === 'rankings') { navigate('feed'); setTimeout(() => searchRef.current?.focus(), 50); return; } searchRef.current?.focus(); searchRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
  const scored = posts.filter(post => {
    const review = entries.get(reviewKey(post))?.result;
    return review?.fact_check && Number.isFinite(review.harm?.score);
  });
  const shown = (page === 'saved' ? Object.values(saved) : scored).filter(post => (tab === 'all' || post.media_attachments?.length) && post.content_text.toLowerCase().includes(query.toLowerCase()));
  const profile = posts[0]?.account || { display_name: 'Donald J. Trump', acct: 'realDonaldTrump', verified: true };
  const done = scored.length;
  const preparing = page === 'feed' && !done && posts.some(post => {
    const entry = entries.get(reviewKey(post));
    return !entry || entry.status === 'queued' || entry.status === 'checking';
  });
  return <>
    <div className="app-layout">
      <aside className="left-sidebar"><div className="left-top"><a href="#" className="brand" onClick={e => { e.preventDefault(); navigate('feed'); }} aria-label="TruthSorta home"><span className="brand-wordmark">Truth<span>Sorta</span><sup aria-hidden="true">*</sup></span></a><span className="reader-label">THE ANNOTATED RECORD</span><nav aria-label="Main navigation">
        <button className={page === 'feed' ? 'nav-item selected' : 'nav-item'} onClick={() => navigate('feed')}><Home size={23} fill={page === 'feed' ? 'currentColor' : 'none'} /><span>Home</span><span className="nav-dot" /></button>
        <button className={page === 'rankings' ? 'nav-item selected' : 'nav-item'} onClick={() => navigate('rankings')} aria-label="Hall of Claims"><Trophy size={23} /><span>Hall of Claims</span></button>
        <button className="nav-item" onClick={focusSearch}><Search size={23} /><span>Search</span></button>
        <button aria-label="Bookmarks" className={page === 'saved' ? 'nav-item selected' : 'nav-item'} onClick={() => navigate('saved')}><Bookmark size={23} fill={page === 'saved' ? 'currentColor' : 'none'} /><span>Bookmarks</span>{Object.keys(saved).length > 0 && <small>{Object.keys(saved).length}</small>}</button>
        <a className="nav-item" href="https://truthsocial.com/@realDonaldTrump" target="_blank" rel="noreferrer"><UserRound size={23} /><span>Trump’s profile</span><ArrowUpRight size={14} /></a>
        <button className="nav-item" onClick={() => setAbout(true)}><ShieldCheck size={23} /><span>About the scores</span></button>
      </nav><button className="primary-button refresh-button" onClick={() => { navigate('feed'); void load(true); }} disabled={loading}><RefreshCw size={18} className={loading ? 'spin' : ''} />Refresh feed</button></div>
      <div className="sidebar-bottom"><div className="reader-avatar"><BookOpen size={21} /></div><div><strong>TruthSorta</strong><span>Posts with marginalia</span></div><button className="icon-button" onClick={() => setAbout(true)} aria-label="About this reader"><MoreHorizontal size={19} /></button></div></aside>
      <main className="feed-column">
        <header className="feed-header"><div><img className="mobile-logo" src="/brand/truthsorta-mark.svg" alt="" /><h1>{page === 'rankings' ? 'Hall of Claims' : page === 'saved' ? 'Bookmarks' : 'TruthSorta'}</h1>{page !== 'rankings' && <span className="feed-tag">ANNOTATED</span>}</div><div className="feed-header-actions"><button className="icon-button" onClick={() => reviews.regradeAll()} aria-label="Regrade saved scores" title="Regrade saved scores without new source checks"><RefreshCw size={18} /></button><button className="icon-button" onClick={() => setAbout(true)} aria-label="How this feed works"><SlidersHorizontal size={20} /></button></div></header>
        {page === 'rankings' ? <RankingsView entries={entries} onDetails={(item, parent) => setDetails({item, parent})} /> : <>
        <div className="feed-tabs" role="tablist" aria-label="Post type"><button role="tab" aria-selected={tab === 'all'} className={tab === 'all' ? 'active' : ''} onClick={() => setTab('all')}>Posts</button><button role="tab" aria-selected={tab === 'media'} className={tab === 'media' ? 'active' : ''} onClick={() => setTab('media')}>Media</button></div>
        <div className="feed-intro"><div className="intro-icon"><ShieldCheck size={20} /></div><div><strong>Trump’s public posts</strong><p>The posts as written, with room in the margins for the evidence.</p></div><button className="icon-button" aria-label="Learn about this feed" onClick={() => setAbout(true)}><Info size={18} /></button></div>
        <div className="mobile-search"><Search size={17} /><input ref={searchRef} aria-label="Search loaded posts" placeholder="Search Trump’s posts" value={query} onChange={e => setQuery(e.target.value)} />{query && <button className="icon-button" aria-label="Clear search" onClick={() => setQuery('')}><X size={15} /></button>}</div>
        <div className="feed-status"><span><span className={loading ? 'status-dot pulsing' : 'status-dot'} />{loading ? 'Loading posts…' : page === 'saved' ? `${Object.keys(saved).length} saved posts` : `${done} of ${posts.length} posts reviewed`}</span><span>{query ? 'Searching loaded posts' : updated ? 'Latest first' : 'Public feed'}</span></div>
        {page === 'feed' && stale && !error && <div className="partial-notice" role="status"><Info size={15} />Showing recently saved posts while Truth Social is unavailable.</div>}
        {loading && !posts.length && <><Skeleton /><Skeleton /><Skeleton /></>}
        {error && <div className="feed-error" role="alert"><Info size={24} /><h2>The feed could not be loaded</h2><p>You can still read posts saved in this browser while the feed is unavailable.</p><button className="secondary-button" onClick={() => load(!posts.length)}><RefreshCw size={15} />Try again</button></div>}
        {shown.map(post => <PostCard key={post.id} post={post} entries={entries} saved={!!saved[post.id]} onSave={() => toggleSave(post)} onDetails={(item, parent) => setDetails({ item, parent })} />)}
        {!loading && !error && !shown.length && <div className="empty-feed">{page === 'saved' ? <Bookmark size={34} /> : query ? <Search size={34} /> : <MessageCircle size={34} />}<h2>{page === 'saved' ? 'No saved posts' : query ? 'No matching scored posts' : preparing ? 'Preparing scored posts' : 'No scored posts available'}</h2><p>{page === 'saved' ? 'Tap the bookmark on any post to save it here.' : query ? 'Search within the completed reviews currently loaded.' : preparing ? 'Posts appear as their reviews finish.' : 'Load earlier posts or refresh to check for completed reviews.'}</p></div>}
        {cursor && page === 'feed' && <button className="load-more" disabled={loading} onClick={() => load()}>{loading ? <LoaderCircle size={18} className="spin" /> : <ArrowDown size={17} />}Load more posts</button>}
        {!cursor && shown.length > 0 && <div className="end-of-feed">You’ve reached the end of the available posts.</div>}
        </>}
        <footer className="feed-footer">TruthSorta · The annotated record<br />Public Truth Social posts with AI-assisted reviews.</footer>
      </main>
      <aside className="right-sidebar"><div className="right-sticky">
        <button className="right-search" onClick={focusSearch} aria-label="Search loaded posts"><Search size={18} /><span>Search Trump’s posts</span><kbd>/</kbd></button>
        <section className="profile-panel"><div className="profile-cover"><span>PUBLIC ACCOUNT</span><ShieldCheck size={46} /></div><div className="profile-content"><Avatar account={profile} size="profile-avatar" /><div className="profile-name"><h2>Donald J. Trump</h2><Verified /></div><span className="profile-handle">@realDonaldTrump</span><p>The source material comes straight from Trump’s public account. The commentary has citations.</p><div className="profile-tags"><span><UserRound size={12} />One public account</span><span><MessageCircle size={12} />First 100 comments</span></div><a className="profile-link" href="https://truthsocial.com/@realDonaldTrump" target="_blank" rel="noreferrer">View on Truth Social<ArrowUpRight size={16} /></a></div></section>
        <button className="rankings-promo" onClick={() => navigate('rankings')}><Trophy size={21} /><span><strong>Hall of Claims</strong><small>The top 20 in each category, with the receipts attached.</small></span><ChevronRight size={17} /></button>
        <section className="signals-panel"><div className="panel-heading"><ShieldCheck size={18} /><h2>Notes on the scoring</h2></div><p>Open a harm meter for its evidence or Christian teaching to see how the language compares with specific verses.</p><div className="legend-row"><span className="legend-dot green" /><strong>Minimal · Low</strong><span>Lower risk</span></div><div className="legend-row"><span className="legend-dot amber" /><strong>Moderate</strong><span>Elevated risk</span></div><div className="legend-row"><span className="legend-dot red" /><strong>High · Critical</strong><span>Severe risks</span></div><p className="legend-note">The breakdown shows how content risks and factuality findings contribute to the harm score.</p><div className="signals-divider" /><div className="source-note"><BookOpen size={18} /><div><strong>Sources and evidence</strong><p>Reviews link to the sources used to assess each claim and explain where evidence is missing.</p></div></div><button className="text-button" onClick={() => setAbout(true)}>How reviews work<ChevronRight size={14} /></button></section>
        <div className="aside-footer"><span>Independent project</span><span>Not affiliated with Truth Social</span></div>
      </div></aside>
    </div>
    <nav className="bottom-nav" aria-label="Mobile navigation"><button aria-label="Home" className={page === 'feed' ? 'selected' : ''} onClick={() => navigate('feed')}><Home size={22} /><span>Home</span></button><button aria-label="Hall of Claims" className={page === 'rankings' ? 'selected' : ''} onClick={() => navigate('rankings')}><Trophy size={22} /><span>Hall of Claims</span></button><button aria-label="Search" onClick={focusSearch}><Search size={22} /><span>Search</span></button><button aria-label="Bookmarks" className={page === 'saved' ? 'selected' : ''} onClick={() => navigate('saved')}><Bookmark size={22} /><span>Saved</span></button><button aria-label="About scores" onClick={() => setAbout(true)}><ShieldCheck size={22} /><span>About</span></button></nav>
    {details && <ReviewDialog key={reviewKey(details.item, details.parent)} {...details} entry={entries.get(reviewKey(details.item, details.parent))} onClose={() => setDetails(null)} />}
    {about && <About onClose={() => setAbout(false)} />}
  </>;
}
function About({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useModal(ref);
  return <dialog className="about-dialog" ref={ref} aria-labelledby="about-title" onCancel={onClose}>
    <button className="icon-button about-close" onClick={onClose} aria-label="Close about"><X size={21} /></button>
    <div className="about-icon"><ShieldCheck size={30} /></div>
    <h2 id="about-title">TruthSorta’s methodology</h2>
    <p>TruthSorta is an independent reader of Donald Trump’s public Truth Social posts. It reviews the earliest 100 available comments on each post, skips routine acknowledgments and slogans, and displays substantive comments whose completed reviews identify harm.</p>
    <h3>The harm ledger</h3>
    <p>The harm score combines contextual risks such as coded hate, dog whistles, dehumanization, targeted harassment, and harmful campaigns with sourced findings about factual claims. Cited disputes start at 20 points and mixed claims at 10. Public stakes, matched evidence passages, and linked harm can raise the contribution. Minor errors are capped at five points, and each additional distinct claim receives half the previous weight.</p>
    <p>Presidential posts receive a separate 50% adjustment for authority and potential reach, although actual exposure is unknown. The combined score is capped at 69 unless the content assessment is already critical, and supported facts do not reduce harm identified in the content. The score breakdown shows these contributions and any cap.</p>
    <h3>The fact-checking desk</h3>
    <p>AI reviews examine text, images when supported, and available context, using web searches to assess factual claims and coded meanings. Each finding explains its evidence and uncertainty. Repeated wording alone does not establish coordination, and a false claim alone does not establish deliberate deception.</p>
    <p>Opinions, satire, and unverified claims receive no falsehood penalty. When evidence is missing or coverage is incomplete, a score of zero leaves factual risk unresolved. Scores reflect the application’s grading rules and are not measured probabilities of harm; the linked sources help readers assess the findings for themselves.</p>
    <h3>How the Christian teaching comparison works</h3>
    <p>The feature compares what a post or comment expresses with selected New Testament teachings about dignity, humility, mercy, service, and truthful speech. Open the comparison to read the relevant verses and how they apply.</p>
    <p>An item can show both alignment and tension. The comparison uses the item’s language and the saved review. Truthfulness comparisons require cited evidence that contradicts a consequential claim. Incidental errors, satire, and unresolved claims are left out.</p>
    <h3>What stays on file</h3>
    <p>Completed reviews are saved across visits, with their check dates shown so readers can judge how current the evidence is. “Regrade saved scores” recalculates from existing evidence without new model or source checks, while “Recheck sources” requests a new review.</p>
    <p>Comments with pending or unavailable reviews are excluded from the list of harmful comments, with their counts and retry status shown separately. An incomplete review does not establish zero harm.</p>
    <div className="evidence-note"><Info size={16} /><span>TruthSorta is not affiliated with Truth Social. You can use it without logging in, and it cannot post, like, or follow on your behalf.</span></div>
  </dialog>;
}
