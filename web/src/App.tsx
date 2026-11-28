import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ArrowDown, ArrowUpRight, Bookmark, BookOpen, CalendarDays, Check, ChevronDown, ChevronRight, Heart, Home, ImageDown, Info, LoaderCircle, MessageCircle, MoreHorizontal, RefreshCw, Repeat2, Search, Share2, ShieldCheck, SlidersHorizontal, Trophy, UserRound, X } from 'lucide-react';
import { Assessment, emptyMediaReview, ReviewDialog } from './Assessment';
import { fetchArchivedFeed, fetchArchivedPost, fetchEditorial, fetchFeed, fetchThread, reviewKey, reviews, safeUrl } from './api';
import { useModal } from './useModal';
import { Avatar, Verified, TextContent, Media } from './PostContent';
import { RankingsView } from './Rankings';
import { CallbackLink, WeeklyRecap } from './Editorial';
import { shareReceipt } from './receipt';
import { routineReply, showsHarm } from './commentFilter';
import type { ArchiveCallback, ArchivedFeed, ArchivedPost, ArchiveFilter, EditorialSnapshot, Post, ReviewEntry, Thread } from './types';

function count(n?: number) { return n == null ? '—' : Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 }).format(n); }
function date(value?: string) {
  if (!value || !Number.isFinite(new Date(value).getTime())) return '';
  const age = Date.now() - new Date(value).getTime();
  if (age >= 0 && age < 60_000) return 'now';
  if (age >= 0 && age < 3_600_000) return `${Math.floor(age / 60_000)}m`;
  if (age >= 0 && age < 86_400_000) return `${Math.floor(age / 3_600_000)}h`;
  return new Date(value).toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(new Date(value).getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) });
}

function PostCard({ post, entries, saved, onSave, onDetails, guessMode = false, callback }: {
  post: Post; entries: Map<string, ReviewEntry>; saved: boolean; onSave: () => void;
  onDetails: (item: Post, parent?: Post) => void; guessMode?: boolean; callback?: ArchiveCallback;
}) {
  const [open, setOpen] = useState(false);
  const [thread, setThread] = useState<Thread | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [visible, setVisible] = useState(10);
  const [copied, setCopied] = useState(false);
  const [guess, setGuess] = useState('');
  const [revealed, setRevealed] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportFailed, setExportFailed] = useState(false);
  const threadPending = useRef(false);
  const entry = entries.get(reviewKey(post));
  const review = entry?.result;
  const fact = review?.fact_check;
  const score = review?.harm?.score;
  const canExport = !!fact && Number.isFinite(score);
  const concealed = guessMode && !revealed && canExport;
  const guessDistance = score != null ? Math.abs(+guess - score) : undefined;
  useEffect(() => {
    if (!guessMode) {
      setRevealed(false);
      setGuess('');
    }
  }, [guessMode]);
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
  async function exportReceipt() {
    if (!review || exporting) return;
    setExporting(true);
    setExportFailed(false);
    try { await shareReceipt(post, review, source); }
    catch { setExportFailed(true); }
    finally { setExporting(false); }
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
    <div className="post-body">
    <div className="post-header"><Avatar account={post.account} /><div className="post-author"><div><strong>{post.account.display_name || 'Donald J. Trump'}</strong>{post.account.verified && <Verified />}<time title={post.created_at}>{date(post.created_at)}</time></div><a href="https://truthsocial.com/@realDonaldTrump" target="_blank" rel="noreferrer">@{post.account.acct || 'realDonaldTrump'}</a></div><a className="icon-button post-more" href={source} target="_blank" rel="noreferrer" aria-label="View original post"><MoreHorizontal size={22} /></a></div>
    {!!post.content_text.trim() && <TextContent text={post.content_text} entry={concealed ? undefined : entry} author={post.account.acct || post.account.username} />}<Media post={post} />
    <div className="post-actions">
      <button className={open ? 'active-action' : ''} onClick={() => open ? setOpen(false) : loadThread()} aria-expanded={open} aria-label={open ? 'Hide comments' : 'Show first 100 comments'}><MessageCircle size={19} /><span>{count(post.replies_count)}</span></button>
      <span title="ReTruths on Truth Social"><Repeat2 size={19} />{count(post.reblogs_count)}</span>
      <span title="Likes on Truth Social"><Heart size={19} />{count(post.favourites_count)}</span>
      <button onClick={onSave} className={saved ? 'saved' : ''} aria-pressed={saved} aria-label={saved ? 'Remove bookmark' : 'Bookmark post'}><Bookmark size={18} fill={saved ? 'currentColor' : 'none'} /></button>
      <button onClick={share} aria-label="Copy post link">{copied ? <Check size={18} /> : <Share2 size={18} />}</button>
    </div>
    </div>
    <aside className="post-notes" aria-label="Post annotations">
      {concealed ? <form className="score-game" onSubmit={event => { event.preventDefault(); setRevealed(true); }}>
        <label htmlFor={`guess-${post.id}`}>Guess the harm score</label>
        <div><input id={`guess-${post.id}`} type="number" min="0" max="100" step="1" placeholder="0–100" value={guess} onChange={event => setGuess(event.target.value)} /><button className="secondary-button" type="submit">{guess === '' ? 'Reveal review' : 'Check guess'}</button></div>
      </form> : <>
      {guessMode && revealed && guess !== '' && score != null && <p className="guess-result" role="status">Your guess {+guess} · Saved score {score} · {guessDistance === 0 ? 'Exact match' : `${guessDistance} ${guessDistance === 1 ? 'point' : 'points'} off`}</p>}
      <Assessment item={post} entry={entry} onOpen={() => onDetails(post)} summarizeEmptyMedia />
      {fact && !emptyMediaReview(post, entry) && <button className="brief-line" onClick={() => onDetails(post)}><span className="brief-mark">In brief</span><span>{fact.summary}</span><ChevronRight size={14} /></button>}
      {callback && <CallbackLink callback={callback} />}
      {canExport && <button className="text-button receipt-action" onClick={exportReceipt} disabled={exporting}><ImageDown size={15} />{exporting ? 'Making image…' : 'Share as image'}</button>}
      {exportFailed && <p className="receipt-error" role="status">The image couldn’t be created. Try again.</p>}
      </>}
    </aside>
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

const feedFilters = ['Has Claims', 'Reviewed', 'High Harm'] as const;
type FeedFilter = typeof feedFilters[number];

type ReaderPage = 'feed' | 'saved' | 'rankings' | 'recap' | 'archive';
const archiveID = (hash: string) => hash.match(/^#post-([0-9]{1,64})$/)?.[1];
function pageFromHash(hash: string): ReaderPage {
  if (hash === '#hall-of-claims' || hash === '#top20') return 'rankings';
  if (hash === '#weekly-recap') return 'recap';
  if (archiveID(hash)) return 'archive';
  return hash === '#saved' ? 'saved' : 'feed';
}

export default function App() {
  const [posts, setPosts] = useState<Post[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(() => pageFromHash(window.location.hash) === 'feed');
  const [error, setError] = useState(false);
  const [stale, setStale] = useState(false);
  const [hash, setHash] = useState(() => window.location.hash);
  const page = pageFromHash(hash);
  const postID = archiveID(hash);
  const [editorial, setEditorial] = useState<EditorialSnapshot | null>(null);
  const [editorialError, setEditorialError] = useState(false);
  const [archive, setArchive] = useState<{id: string; post?: ArchivedPost; failed?: boolean}>();
  const editorialPending = useRef(false);
  const editorialFetchedAt = useRef(0);
  const [tab, setTab] = useState<'all' | 'media'>('all');
  const [guessMode, setGuessMode] = useState(false);
  const [filter, setFilter] = useState<FeedFilter>('Has Claims');
  const cachedFilter = page === 'feed' && filter !== 'Reviewed' ? filter === 'Has Claims' ? 'claims' : 'high_harm' : null;
  const [cachedFeeds, setCachedFeeds] = useState<Partial<Record<ArchiveFilter, ArchivedFeed>>>({});
  const [cachedBusy, setCachedBusy] = useState<Partial<Record<ArchiveFilter, boolean>>>({});
  const [cachedError, setCachedError] = useState<Partial<Record<ArchiveFilter, boolean>>>({});
  const cachedRequests = useRef(new Set<ArchiveFilter>());
  const cachedPage = cachedFilter ? cachedFeeds[cachedFilter] : undefined;
  const loadingCached = cachedFilter ? !!cachedBusy[cachedFilter] : false;
  const failedCached = cachedFilter ? !!cachedError[cachedFilter] : false;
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
  async function loadCachedFeed(selection: ArchiveFilter, before?: string) {
    if (cachedRequests.current.has(selection)) return;
    cachedRequests.current.add(selection);
    setCachedBusy(previous => ({...previous, [selection]: true}));
    setCachedError(previous => ({...previous, [selection]: false}));
    try {
      const response = await fetchArchivedFeed(selection, before);
      for (const {item, review} of response.items) reviews.seed(item, undefined, review);
      setCachedFeeds(previous => {
        const items = new Map((before ? previous[selection]?.items || [] : []).map(row => [row.item.id, row]));
        response.items.forEach(row => items.set(row.item.id, row));
        return {...previous, [selection]: {...response, items: [...items.values()]}};
      });
    } catch {
      setCachedError(previous => ({...previous, [selection]: true}));
    } finally {
      cachedRequests.current.delete(selection);
      setCachedBusy(previous => ({...previous, [selection]: false}));
    }
  }
  async function loadEditorial(force = false) {
    if (editorialPending.current || (!force && Date.now() - editorialFetchedAt.current < 60_000)) return;
    editorialPending.current = true;
    setEditorialError(false);
    try {
      setEditorial(await fetchEditorial());
      editorialFetchedAt.current = Date.now();
    }
    catch { setEditorialError(true); }
    finally { editorialPending.current = false; }
  }
  useEffect(() => { if (page !== 'saved') void loadEditorial(); }, [page]);
  useEffect(() => { if (cachedFilter && !cachedPage) void loadCachedFeed(cachedFilter); }, [cachedFilter]);
  useEffect(() => {
    if (!postID) return;
    let cancelled = false;
    fetchArchivedPost(postID).then(post => {
      if (cancelled) return;
      reviews.seed(post.item, undefined, post.review);
      setArchive({id: postID, post});
    }).catch(() => { if (!cancelled) setArchive({id: postID, failed: true}); });
    return () => { cancelled = true; };
  }, [postID]);
  useEffect(() => { if (page === 'feed' && !initial.current) { initial.current = true; void load(true); } }, [page]);
  useEffect(() => { const changed = () => { setHash(window.location.hash); setQuery(''); window.scrollTo(0, 0); }; window.addEventListener('hashchange', changed); return () => window.removeEventListener('hashchange', changed); }, []);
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
  function navigate(next: Exclude<ReaderPage, 'archive'>) {
    const target = `#${{feed: 'home', saved: 'saved', rankings: 'hall-of-claims', recap: 'weekly-recap'}[next]}`;
    setHash(target);
    window.location.hash = target;
    setQuery('');
    window.scrollTo(0, 0);
  }
  const scored = posts.filter(post => {
    const review = entries.get(reviewKey(post))?.result;
    return review?.fact_check && Number.isFinite(review.harm?.score);
  });
  const recentByID = new Map(posts.map(post => [post.id, post]));
  const displayed = new Map(scored.map(post => [post.id, post]));
  cachedPage?.items.forEach(({item}) => displayed.set(item.id, recentByID.get(item.id) || item));
  const candidates = cachedPage?.items.length ? [...displayed.values()].sort(
    (a, b) => b.id.length - a.id.length || b.id.localeCompare(a.id),
  ) : scored;
  const shown = (page === 'saved' ? Object.values(saved) : candidates).filter(post => {
    if (tab === 'media' && !post.media_attachments?.length) return false;
    if (!post.content_text.toLowerCase().includes(query.trim().toLowerCase())) return false;
    if (page === 'saved' || filter === 'Reviewed') return true;
    const review = entries.get(reviewKey(post))?.result;
    if (!review?.fact_check || !Number.isFinite(review.harm?.score)) return false;
    if (filter === 'Has Claims') return review.fact_check.fact_check_status !== 'no_verifiable_claim' && review.fact_check.claims.some(claim =>
      claim.claim.trim() && claim.verdict !== 'opinion' && claim.verdict !== 'satire',
    );
    return review.harm?.level === 'high' || review.harm?.level === 'critical';
  });
  const profile = posts[0]?.account || { display_name: 'Donald J. Trump', acct: 'realDonaldTrump', verified: true };
  const done = scored.length;
  const scoredIds = new Set(scored.map(post => post.id));
  const pending = posts.filter(post => !scoredIds.has(post.id) && entries.get(reviewKey(post))?.status !== 'error').length;
  const unavailable = posts.length - done - pending;
  const preparing = page === 'feed' && pending > 0;
  const refining = !!query.trim() || tab === 'media';
  const nextPage = cachedFilter && cachedPage ? cachedPage.next_cursor : cursor;
  const loadingFeed = loading || loadingCached;
  const noMatches = refining || done > 0 || !!cachedPage?.items.length;
  const emptyTitle = page === 'saved' ? 'No saved posts' :
    noMatches ? (cachedFilter === 'claims' && !refining ? 'No reviewed posts with claims' : 'No matching scored posts') :
    preparing ? 'Preparing scored posts' : 'No scored posts available';
  const emptyText = page === 'saved' ? 'Tap the bookmark on any post to save it here.' :
    noMatches ? 'Change the filters or load earlier posts.' :
    preparing ? 'Posts appear as their reviews finish.' : 'Refresh to check for completed reviews.';
  return <>
    <div className={`app-layout ${page === 'feed' || page === 'archive' ? 'wide-reader' : ''}`}>
      <aside className="left-sidebar"><div className="left-top"><a href="#" className="brand" onClick={e => { e.preventDefault(); navigate('feed'); }} aria-label="TruthSorta home"><span className="brand-wordmark">Truth<span>Sorta</span><sup aria-hidden="true">*</sup></span></a><span className="reader-label">THE ANNOTATED RECORD</span><nav aria-label="Main navigation">
        <button className={page === 'feed' ? 'nav-item selected' : 'nav-item'} onClick={() => navigate('feed')}><Home size={23} fill={page === 'feed' ? 'currentColor' : 'none'} /><span>Home</span><span className="nav-dot" /></button>
        <button className={page === 'rankings' ? 'nav-item selected' : 'nav-item'} onClick={() => navigate('rankings')} aria-label="Hall of Claims"><Trophy size={23} /><span>Hall of Claims</span></button>
        <button aria-label="Weekly recap" className={page === 'recap' ? 'nav-item selected' : 'nav-item'} onClick={() => navigate('recap')}><CalendarDays size={23} /><span>Weekly recap</span></button>
        <button aria-label="Bookmarks" className={page === 'saved' ? 'nav-item selected' : 'nav-item'} onClick={() => navigate('saved')}><Bookmark size={23} fill={page === 'saved' ? 'currentColor' : 'none'} /><span>Bookmarks</span>{Object.keys(saved).length > 0 && <small>{Object.keys(saved).length}</small>}</button>
        <a className="nav-item" href="https://truthsocial.com/@realDonaldTrump" target="_blank" rel="noreferrer"><UserRound size={23} /><span>Trump’s profile</span><ArrowUpRight size={14} /></a>
        <button className="nav-item" onClick={() => setAbout(true)}><ShieldCheck size={23} /><span>About the scores</span></button>
      </nav></div>
      <div className="sidebar-bottom"><div className="reader-avatar"><BookOpen size={21} /></div><div><strong>TruthSorta</strong><span>Posts with marginalia</span></div><button className="icon-button" onClick={() => setAbout(true)} aria-label="About this reader"><MoreHorizontal size={19} /></button></div></aside>
      <main className="feed-column">
        <header className="feed-header"><div><img className="mobile-logo" src="/brand/truthsorta-mark.svg" alt="" /><h1>{page === 'rankings' ? 'Hall of Claims' : page === 'saved' ? 'Bookmarks' : page === 'recap' ? 'Weekly recap' : page === 'archive' ? 'From the archive' : 'TruthSorta'}</h1>{page === 'feed' && <span className="feed-tag">ANNOTATED</span>}</div><div className="feed-header-actions">{page === 'feed' && <button className="icon-button" onClick={() => { void load(true); void loadEditorial(true); if (cachedFilter) void loadCachedFeed(cachedFilter); }} disabled={loadingFeed} aria-label="Refresh feed" title="Refresh feed"><RefreshCw size={18} className={loadingFeed ? 'spin' : ''} /></button>}<button className="icon-button" onClick={() => setAbout(true)} aria-label="How this feed works"><SlidersHorizontal size={20} /></button></div></header>
        {page === 'rankings' && <RankingsView entries={entries} callbacks={editorial?.callbacks} onDetails={(item, parent) => setDetails({item, parent})} />}
        {page === 'recap' && <WeeklyRecap data={editorial} error={editorialError} onRetry={() => loadEditorial(true)} />}
        {postID && <section aria-label="Saved post from the archive">
          <button className="text-button archive-return" onClick={() => navigate('feed')}>Back to the feed</button>
          {archive?.id !== postID ? <div className="thread-loading" role="status"><LoaderCircle size={18} className="spin" />Opening the saved post…</div> :
            archive.failed ? <div className="feed-error" role="alert"><Info size={21} /><p>This saved post couldn’t be loaded.</p></div> :
            archive.post && <PostCard key={postID} post={archive.post.item} entries={entries} callback={editorial?.callbacks[postID]}
              saved={!!saved[postID]} onSave={() => toggleSave(archive.post!.item)} onDetails={(item, parent) => setDetails({item, parent})} />}
        </section>}
        {(page === 'feed' || page === 'saved') && <>
        <div className="feed-tabs" role="tablist" aria-label="Post type"><button role="tab" aria-selected={tab === 'all'} className={tab === 'all' ? 'active' : ''} onClick={() => setTab('all')}>Posts</button><button role="tab" aria-selected={tab === 'media'} className={tab === 'media' ? 'active' : ''} onClick={() => setTab('media')}>Media</button></div>
        <div className="feed-intro"><div className="intro-icon"><ShieldCheck size={20} /></div><div><strong>Trump’s public posts</strong><p>The posts as written, with room in the margins for the evidence.</p></div></div>
        <div className="feed-search"><Search size={17} /><input ref={searchRef} aria-label="Search loaded posts" placeholder="Search Trump’s posts" value={query} onChange={e => setQuery(e.target.value)} />{query && <button className="icon-button" aria-label="Clear search" onClick={() => setQuery('')}><X size={15} /></button>}</div>
        {page === 'feed' && <div className="feed-filters" role="group" aria-label="Feed filters">{feedFilters.map(option => <button key={option} aria-pressed={filter === option} onClick={() => setFilter(option)}>{option}</button>)}<button className="guess-toggle" aria-pressed={guessMode} onClick={() => setGuessMode(value => !value)}>Guess the Score</button></div>}
        <div className="feed-status" role="status"><span><span className={loading ? 'status-dot pulsing' : 'status-dot'} />{cachedPage?.items.length ? `${shown.length} ${cachedFilter === 'claims' ? 'with claims' : 'high harm'}` : loading ? 'Loading posts…' : page === 'saved' ? `${Object.keys(saved).length} saved posts` : `${done} of ${posts.length} posts reviewed`}</span><span>{page === 'feed' && !loading && (pending > 0 || unavailable > 0) ? [pending > 0 && `${pending} in review`, unavailable > 0 && `${unavailable} unavailable`].filter(Boolean).join(' · ') : updated ? 'Latest first' : 'Public feed'}</span></div>
        {page === 'feed' && stale && !error && <div className="partial-notice" role="status"><Info size={15} />Showing recently saved posts while Truth Social is unavailable.</div>}
        {loadingFeed && !shown.length && (loadingCached || !posts.length) && <><Skeleton /><Skeleton /><Skeleton /></>}
        {error && !cachedPage?.items.length && <div className="feed-error" role="alert"><Info size={24} /><h2>The feed could not be loaded</h2><p>You can still read posts saved in this browser while the feed is unavailable.</p><button className="secondary-button" onClick={() => load(!posts.length)}><RefreshCw size={15} />Try again</button></div>}
        {failedCached && cachedFilter && <div className="partial-notice" role="status"><Info size={15} />Earlier reviewed posts couldn’t be loaded.<button className="text-button" onClick={() => loadCachedFeed(cachedFilter)}>Retry</button></div>}
        {shown.map(post => <PostCard key={post.id} post={post} entries={entries} guessMode={page === 'feed' && guessMode} callback={editorial?.callbacks[post.id]} saved={!!saved[post.id]} onSave={() => toggleSave(post)} onDetails={(item, parent) => setDetails({ item, parent })} />)}
        {!loadingFeed && !error && !shown.length && <div className="empty-feed">{page === 'saved' ? <Bookmark size={34} /> : query ? <Search size={34} /> : <MessageCircle size={34} />}<h2>{emptyTitle}</h2><p>{emptyText}</p></div>}
        {nextPage && page === 'feed' && <button className="load-more" disabled={loadingFeed} onClick={() => cachedFilter && cachedPage ? loadCachedFeed(cachedFilter, nextPage) : load()}>{loadingFeed ? <LoaderCircle size={18} className="spin" /> : <ArrowDown size={17} />}Load more posts</button>}
        {!nextPage && shown.length > 0 && !loadingFeed && <div className="end-of-feed">You’ve reached the end of the available posts.</div>}
        </>}
        <footer className="feed-footer">TruthSorta · The annotated record<br />Public Truth Social posts with AI-assisted reviews.</footer>
      </main>
      <aside className="right-sidebar"><div className="right-sticky">
        <section className="profile-panel"><div className="profile-cover"><span>PUBLIC ACCOUNT</span><ShieldCheck size={46} /></div><div className="profile-content"><Avatar account={profile} size="profile-avatar" /><div className="profile-name"><h2>Donald J. Trump</h2><Verified /></div><span className="profile-handle">@realDonaldTrump</span><p>The source material comes straight from Trump’s public account. The commentary has citations.</p><div className="profile-tags"><span><UserRound size={12} />One public account</span><span><MessageCircle size={12} />First 100 comments</span></div><a className="profile-link" href="https://truthsocial.com/@realDonaldTrump" target="_blank" rel="noreferrer">View on Truth Social<ArrowUpRight size={16} /></a></div></section>
        <button className="rankings-promo" onClick={() => navigate('rankings')}><Trophy size={21} /><span><strong>Hall of Claims</strong><small>The top 20 in each category, with the receipts attached.</small></span><ChevronRight size={17} /></button>
        <section className="signals-panel"><div className="panel-heading"><ShieldCheck size={18} /><h2>Notes on the scoring</h2></div><p>Open a harm meter for its evidence or Christian teaching to see how the language compares with specific verses.</p><div className="legend-row"><span className="legend-dot green" /><strong>Minimal · Low</strong><span>Lower risk</span></div><div className="legend-row"><span className="legend-dot amber" /><strong>Moderate</strong><span>Elevated risk</span></div><div className="legend-row"><span className="legend-dot red" /><strong>High · Critical</strong><span>Severe risks</span></div><p className="legend-note">The breakdown shows how content risks and factuality findings contribute to the harm score.</p><div className="signals-divider" /><div className="source-note"><BookOpen size={18} /><div><strong>Sources and evidence</strong><p>Reviews link to the sources used to assess each claim and explain where evidence is missing.</p></div></div><button className="text-button" onClick={() => setAbout(true)}>How reviews work<ChevronRight size={14} /></button></section>
        <div className="aside-footer"><span>Independent project</span><span>Not affiliated with Truth Social</span></div>
      </div></aside>
    </div>
    <nav className="bottom-nav" aria-label="Mobile navigation"><button aria-label="Home" className={page === 'feed' ? 'selected' : ''} onClick={() => navigate('feed')}><Home size={22} /><span>Home</span></button><button aria-label="Hall of Claims" className={page === 'rankings' ? 'selected' : ''} onClick={() => navigate('rankings')}><Trophy size={22} /><span>Hall of Claims</span></button><button aria-label="Bookmarks" className={page === 'saved' ? 'selected' : ''} onClick={() => navigate('saved')}><Bookmark size={22} /><span>Saved</span></button><button aria-label="Weekly recap" className={page === 'recap' ? 'selected' : ''} onClick={() => navigate('recap')}><CalendarDays size={22} /><span>Recap</span></button></nav>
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
    <button className="secondary-button about-regrade" onClick={() => { reviews.regradeAll(); onClose(); }}>Regrade saved scores</button>
    <p>Comments with pending or unavailable reviews are excluded from the list of harmful comments, with their counts and retry status shown separately. An incomplete review does not establish zero harm.</p>
    <div className="evidence-note"><Info size={16} /><span>TruthSorta is not affiliated with Truth Social. You can use it without logging in, and it cannot post, like, or follow on your behalf.</span></div>
  </dialog>;
}
