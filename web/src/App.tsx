import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type MouseEvent } from 'react';
import { ArrowDown, ArrowUpRight, Bookmark, CalendarDays, Check, ChevronDown, Heart, Home, Info, LoaderCircle, MessageCircle, RefreshCw, Repeat2, Search, Share2, ShieldCheck, Trophy, UserRound, X } from 'lucide-react';
import { CardFacts, emptyMediaReview, ReviewDialog } from './Assessment';
import { ActualTruth } from './ActualTruth';
import { fetchArchivedFeed, fetchArchivedPost, fetchEditorial, fetchFeed, fetchThread, reviewKey, reviews } from './api';
import { dismissOnBackdrop, modalTrigger, useModal } from './useModal';
import { ImageEvidence, Media } from './PostContent';
import { RankingsView } from './Rankings';
import { CallbackLink, WeeklyRecap } from './Editorial';
import { HarmGuess } from './HarmGuess';
import { CardAuthor, CardHeader, CardOriginal, CardScore, CardShareImage, CardTargets, CardTeaching, identifiedTargets, itemSourceUrl } from './ReviewCard';
import { routineReply, showsHarm } from './commentFilter';
import { completedReview } from './reviewStatus';
import { severityPalette } from './severity';
import type { ArchiveCallback, ArchivedFeed, ArchivedPost, ArchiveFilter, EditorialSnapshot, Post, ReviewEntry, Thread } from './types';

function count(n?: number) { return n == null ? '—' : Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 }).format(n); }
function ReaderReviewNotes({ item, kind, parent, entry, onOpen }: {
  item: Post; kind: 'post' | 'comment'; parent?: Post; entry?: ReviewEntry; onOpen: () => void;
}) {
  const review = entry?.result;
  const hasNotes = !!review && !emptyMediaReview(item, entry);
  const targets = review ? identifiedTargets(review) : [];
  const brief = kind === 'comment' ? review?.fact_check?.summary.trim() : undefined;
  return <footer className="rank-comment-review" aria-label={hasNotes ? 'TruthSorta review notes' : 'Card actions'}>
    {hasNotes && <>
      <div className="reader-note-heading">
        <span className="rank-comment-review-label">Review notes</span>
        <CardFacts entry={entry} onOpen={onOpen} />
      </div>
      <ImageEvidence entry={entry} />
      {(targets.length > 0 || brief) && <div className="rank-comment-record">
        <CardTargets targets={targets} />
        {brief && <p className="rank-comment-facts">{brief}</p>}
      </div>}
      <CardTeaching review={review} />
    </>}
    <div className="rank-card-footer">
      {review && <button type="button" className="text-button" aria-haspopup="dialog" onClick={modalTrigger(onOpen)}>Review &amp; sources</button>}
      <CardShareImage item={item} review={review} parent={parent} kind={kind} />
      <a href={itemSourceUrl(item)} target="_blank" rel="noreferrer" aria-label={`View original ${kind}`}>View original<ArrowUpRight size={14} aria-hidden="true" /></a>
    </div>
  </footer>;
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
  const [revealed, setRevealed] = useState(false);
  const threadPending = useRef(false);
  const threadToggle = useRef<HTMLButtonElement>(null);
  const threadID = useId();
  const entry = entries.get(reviewKey(post));
  const review = entry?.result;
  const fact = review?.fact_check;
  const concealed = guessMode && !revealed && !!fact && !!review?.harm;
  const visibleEntry = concealed ? undefined : entry;
  useEffect(() => {
    if (!guessMode) setRevealed(false);
  }, [guessMode]);
  const source = itemSourceUrl(post);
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
  const harmful = replies.filter(reply => showsHarm(reply.review)).sort(
    (a, b) => (b.review?.result?.harm?.score || 0) - (a.review?.result?.harm?.score || 0),
  );
  const hidden = replies.filter(reply => completedReview(reply.review?.result) && !showsHarm(reply.review)).length;
  return <article className="post-card" data-testid="post-card" id={`post-${post.id}`}>
    <div className="post-body capture-card ranked-comment-card">
      <CardHeader />
      <div className="rank-comment-header">
        <CardAuthor item={post} headingLevel={2} inlineDate />
        {!concealed && review && <CardScore item={post} review={review} onOpen={() => onDetails(post)} />}
      </div>
      <CardOriginal kind="post" item={post} entry={visibleEntry} />
      <Media post={post} entry={entry} hideHighlights={concealed} hideImageEvidence />
      <div className="post-actions">
        <button ref={threadToggle} className={open ? 'active-action' : ''} onClick={() => open ? setOpen(false) : loadThread()} aria-expanded={open} aria-controls={open ? threadID : undefined} aria-label={open ? 'Hide comments' : 'Show first 100 comments'}><MessageCircle aria-hidden="true" size={19} /><span>{count(post.replies_count)}</span></button>
        <span title="ReTruths on Truth Social"><Repeat2 aria-hidden="true" size={19} />{count(post.reblogs_count)}<span className="visually-hidden"> ReTruths on Truth Social</span></span>
        <span title="Likes on Truth Social"><Heart aria-hidden="true" size={19} />{count(post.favourites_count)}<span className="visually-hidden"> likes on Truth Social</span></span>
        <button onClick={onSave} className={saved ? 'saved' : ''} aria-pressed={saved} aria-label={saved ? 'Remove bookmark' : 'Bookmark post'}><Bookmark aria-hidden="true" size={18} fill={saved ? 'currentColor' : 'none'} /></button>
        <button onClick={share} aria-label="Copy post link">{copied ? <Check aria-hidden="true" size={18} /> : <Share2 aria-hidden="true" size={18} />}</button>
      </div>
      <span className="visually-hidden" role="status">{copied && 'Post link copied.'}</span>
      <ReaderReviewNotes item={post} kind="post" entry={visibleEntry} onOpen={() => onDetails(post)} />
    </div>
    <aside className="post-notes" aria-label="Post annotations">
      {guessMode && fact && review?.harm && <HarmGuess postID={post.id} savedLevel={review.harm.level} revealed={revealed} onReveal={() => setRevealed(true)} />}
      {!concealed && <>
        <ActualTruth post={post} entry={entry} onOpen={() => onDetails(post)} />
        {callback && <CallbackLink callback={callback} />}
      </>}
    </aside>
    {open && <section id={threadID} className="thread" aria-label="Comments" data-testid="thread">
      <div className="thread-heading"><div><h3>Comments with identified harm <span>{harmful.length}</span></h3><p>From the first 100 · Highest harm first</p></div><button className="icon-button" onClick={() => {
        setOpen(false);
        threadToggle.current?.focus();
      }} aria-label="Collapse comments"><ChevronDown aria-hidden="true" size={19} className="rotate" /></button></div>
      {loading && <div className="thread-loading" role="status"><LoaderCircle aria-hidden="true" size={18} className="spin" />Loading comments…</div>}
      {error && <div className="thread-error" role="alert">Comments couldn’t be loaded.<button className="text-button" onClick={loadThread}>Try again</button></div>}
      {thread && <>
        {!thread.comments_coverage.complete && thread.comments_coverage.stop_reason !== 'comment_limit' && <div className="partial-notice"><Info aria-hidden="true" size={15} />Only part of this thread is available ({thread.comments_fetched} comments retrieved).</div>}
        <div className="comment-selection-note">{thread.comments_fetched} retrieved · {thread.comments_skipped} routine replies skipped · {hidden} without identified harm</div>
        {!harmful.length && <div className="empty-comments">No reviewed comments with identified harm.</div>}
        {harmful.slice(0, visible).map(({comment, review}) => <Comment key={comment.id} item={comment} parent={post} entry={review} onOpen={() => onDetails(comment, post)} />)}
        {visible < harmful.length && <button className="more-comments" onClick={() => setVisible(v => Math.min(v + 20, 100))}>Show {Math.min(20, harmful.length - visible)} more comments<ChevronDown aria-hidden="true" size={16} /></button>}
      </>}
    </section>}
  </article>;
}
function Comment({ item, parent, entry, onOpen }: { item: Post; parent: Post; entry?: ReviewEntry; onOpen: () => void }) {
  return <article className="comment capture-card ranked-comment-card" data-testid="comment">
    <CardHeader />
    <div className="rank-comment-header">
      <CardAuthor item={item} headingLevel={4} inlineDate />
      {entry?.result && <CardScore item={item} review={entry.result} onOpen={onOpen} />}
    </div>
    <CardOriginal kind="comment" item={item} entry={entry} />
    <Media post={item} entry={entry} hideImageEvidence />
    <ReaderReviewNotes item={item} kind="comment" parent={parent} entry={entry} onOpen={onOpen} />
  </article>;
}
function Skeleton() { return <div className="post-skeleton" aria-label="Loading posts"><div><i /><span /></div><b /><b /><b className="short" /><section /></div>; }
function loadSaved(): Record<string, Post> { try { const value = JSON.parse(localStorage.getItem('truth-reader-bookmarks') || '{}'); return Object.fromEntries(Object.entries(value).filter(([, p]) => typeof p === 'object' && p && 'id' in p && 'account' in p && 'content_text' in p)) as Record<string, Post>; } catch { return {}; } }

const feedFilters = ['Has Claims', 'Reviewed', 'High Harm'] as const;
type FeedFilter = typeof feedFilters[number];
const postTypes = [['all', 'Posts'], ['media', 'Media']] as const;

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
  const entries = useSyncExternalStore(reviews.subscribe, reviews.snapshot);
  const initial = useRef(false);
  const loadingRef = useRef(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  const lastHash = useRef(hash);
  async function load(reset = false) {
    if (loadingRef.current) return;
    loadingRef.current = true; setLoading(true); setError(false);
    try {
      const response = await fetchFeed(reset ? undefined : cursor || undefined);
      const valid = response.posts.filter(post => !post.account.acct || post.account.acct.toLowerCase() === 'realdonaldtrump');
      setPosts(previous => { const map = new Map((reset ? [] : previous).map(p => [p.id, p])); valid.forEach(p => map.set(p.id, p)); return [...map.values()]; });
      setCursor(response.next_cursor);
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
  useEffect(() => {
    const changed = () => {
      setHash(window.location.hash);
      setQuery('');
      setDetails(null);
      setAbout(false);
    };
    window.addEventListener('hashchange', changed);
    return () => window.removeEventListener('hashchange', changed);
  }, []);
  useLayoutEffect(() => {
    if (lastHash.current === hash) return;
    lastHash.current = hash;
    mainRef.current?.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }, [hash]);
  useEffect(() => { try { localStorage.setItem('truth-reader-bookmarks', JSON.stringify(saved)); } catch { /* Reading still works without browser storage. */ } }, [saved]);
  useEffect(() => { if (page === 'saved') Object.values(saved).forEach(post => reviews.enqueue(post)); }, [page, saved]);
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (event.key === '/' && searchRef.current && !event.defaultPrevented && !event.altKey && !event.ctrlKey && !event.metaKey &&
          !(event.target instanceof HTMLElement && (event.target.isContentEditable || event.target.closest('input, textarea, select'))) && !document.querySelector('dialog[open]')) {
        event.preventDefault(); searchRef.current.focus();
      }
    };
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, []);
  function toggleSave(post: Post) { setSaved(previous => { const next = { ...previous }; if (next[post.id]) delete next[post.id]; else next[post.id] = post; return next; }); }
  function revisitPage(event: MouseEvent<HTMLAnchorElement>) {
    if (event.currentTarget.hash !== window.location.hash || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || event.button !== 0) return;
    event.preventDefault();
    setQuery('');
    mainRef.current?.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }
  const scored = posts.filter(post => completedReview(entries.get(reviewKey(post))?.result));
  const recentByID = new Map(posts.map(post => [post.id, post]));
  const displayed = new Map(scored.map(post => [post.id, post]));
  cachedPage?.items.forEach(({item}) => displayed.set(item.id, recentByID.get(item.id) || item));
  const candidates = cachedPage?.items.length ? [...displayed.values()].sort(
    (a, b) => b.id.length - a.id.length || b.id.localeCompare(a.id),
  ) : scored;
  const shown = (page === 'saved' ? Object.values(saved) : candidates).filter(post => {
    if (tab === 'media' && !post.media_attachments?.length) return false;
    if (!post.content_text.toLowerCase().includes(query.trim().toLowerCase())) return false;
    const review = entries.get(reviewKey(post))?.result;
    if (!completedReview(review)) return false;
    if (page === 'saved' || filter === 'Reviewed') return true;
    if (filter === 'Has Claims') return review.has_post_claim ?? (
      !!post.content_text.replace(/https?:\/\/\S+/gi, '').trim() &&
      review.fact_check.fact_check_status !== 'no_verifiable_claim' &&
      review.fact_check.claims.some(claim => claim.claim.trim() && claim.verdict !== 'opinion' && claim.verdict !== 'satire')
    );
    return review.harm?.level === 'high' || review.harm?.level === 'critical';
  });
  const done = scored.length;
  const archived = archive?.post;
  const detailsEntry = details ? entries.get(reviewKey(details.item, details.parent)) : undefined;
  const refining = !!query.trim() || tab === 'media';
  const nextPage = cachedFilter && cachedPage ? cachedPage.next_cursor : cursor;
  const loadingFeed = loading || loadingCached;
  const noMatches = refining || done > 0 || !!cachedPage?.items.length;
  const emptyTitle = page === 'saved' ? 'No reviewed bookmarks to show' :
    noMatches ? (cachedFilter === 'claims' && !refining ? 'No reviewed posts with claims' : 'No matching scored posts') :
    'No completed reviews to show';
  const emptyText = page === 'saved' ? 'Bookmark a reviewed post to save it here.' :
    noMatches ? 'Change the filters or load earlier posts.' :
    'Refresh to check for reviewed posts.';
  return <>
    <a className="skip-link" href="#main-content" onClick={event => {
      event.preventDefault();
      mainRef.current?.focus({ preventScroll: true });
      window.scrollTo(0, 0);
    }}>Skip to main content</a>
    <div className={`app-layout ${page === 'feed' || page === 'archive' || page === 'saved' ? 'wide-reader' : ''}`}>
      <aside className="left-sidebar"><div className="left-top"><a href="#home" className="brand" onClick={revisitPage} aria-label="TruthSorta home"><span className="brand-wordmark">Truth<span>Sorta</span><sup aria-hidden="true">*</sup></span></a><nav aria-label="Main navigation">
        <a className={page === 'feed' ? 'nav-item selected' : 'nav-item'} href="#home" onClick={revisitPage} aria-current={page === 'feed' ? 'page' : undefined}><Home aria-hidden="true" size={23} fill={page === 'feed' ? 'currentColor' : 'none'} /><span>Home</span><span className="nav-dot" /></a>
        <a className={page === 'rankings' ? 'nav-item selected' : 'nav-item'} href="#hall-of-claims" onClick={revisitPage} aria-current={page === 'rankings' ? 'page' : undefined} aria-label="Hall of Claims"><Trophy aria-hidden="true" size={23} /><span>Hall of Claims</span></a>
        <a aria-label="Weekly recap" className={page === 'recap' ? 'nav-item selected' : 'nav-item'} href="#weekly-recap" onClick={revisitPage} aria-current={page === 'recap' ? 'page' : undefined}><CalendarDays aria-hidden="true" size={23} /><span>Weekly recap</span></a>
        <a aria-label="Bookmarks" className={page === 'saved' ? 'nav-item selected' : 'nav-item'} href="#saved" onClick={revisitPage} aria-current={page === 'saved' ? 'page' : undefined}><Bookmark aria-hidden="true" size={23} fill={page === 'saved' ? 'currentColor' : 'none'} /><span>Bookmarks</span>{Object.keys(saved).length > 0 && <small>{Object.keys(saved).length}</small>}</a>
        <a className="nav-item" href="https://truthsocial.com/@realDonaldTrump" target="_blank" rel="noreferrer"><UserRound aria-hidden="true" size={23} /><span>Trump’s profile</span><ArrowUpRight aria-hidden="true" size={14} /></a>
        <button className="nav-item" aria-haspopup="dialog" onClick={modalTrigger(() => setAbout(true))}><ShieldCheck aria-hidden="true" size={23} /><span>About the scores</span></button>
      </nav></div></aside>
      <main ref={mainRef} id="main-content" className="feed-column" tabIndex={-1}>
        <header className="feed-header"><div><img className="mobile-logo" src="/brand/truthsorta-mark.svg" alt="" /><h1>{page === 'rankings' ? 'Hall of Claims' : page === 'saved' ? 'Bookmarks' : page === 'recap' ? 'Weekly recap' : page === 'archive' ? 'From the archive' : 'TruthSorta'}</h1></div><div className="feed-header-actions">{page === 'feed' && <button className="icon-button" onClick={() => { void load(true); void loadEditorial(true); if (cachedFilter) void loadCachedFeed(cachedFilter); }} disabled={loadingFeed} aria-label="Refresh feed" title="Refresh feed"><RefreshCw aria-hidden="true" size={18} className={loadingFeed ? 'spin' : ''} /></button>}<button className="icon-button" aria-haspopup="dialog" onClick={modalTrigger(() => setAbout(true))} aria-label="How this feed works" title="How this feed works"><Info aria-hidden="true" size={20} /></button></div></header>
        {page === 'rankings' && <RankingsView entries={entries} callbacks={editorial?.callbacks} onDetails={(item, parent) => setDetails({item, parent})} />}
        {page === 'recap' && <WeeklyRecap data={editorial} error={editorialError} onRetry={() => loadEditorial(true)} />}
        {postID && <section aria-label="Saved post from the archive">
          <a className="text-button archive-return" href="#home" onClick={revisitPage}>Back to the feed</a>
          {archive?.id !== postID ? <div className="thread-loading" role="status"><LoaderCircle aria-hidden="true" size={18} className="spin" />Opening the saved post…</div> :
            archived && completedReview(entries.get(reviewKey(archived.item))?.result) ?
              <PostCard key={postID} post={archived.item} entries={entries} callback={editorial?.callbacks[postID]}
                saved={!!saved[postID]} onSave={() => toggleSave(archived.item)} onDetails={(item, parent) => setDetails({item, parent})} /> :
              <div className="empty-feed"><p>No reviewed post to show.</p></div>}
        </section>}
        {(page === 'feed' || page === 'saved') && <>
        <div className="feed-tabs" role="tablist" aria-label="Post type">{postTypes.map(([type, label]) =>
          <button key={type} id={`feed-tab-${type}`} role="tab" aria-selected={tab === type} aria-controls="feed-results" tabIndex={tab === type ? 0 : -1}
            className={tab === type ? 'active' : ''} onClick={() => setTab(type)} onKeyDown={event => {
              if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
              event.preventDefault();
              const next = event.key === 'Home' ? 'all' : event.key === 'End' ? 'media' : type === 'all' ? 'media' : 'all';
              setTab(next);
              document.getElementById(`feed-tab-${next}`)?.focus();
            }}>{label}</button>)}</div>
        <div id="feed-results" role="tabpanel" aria-labelledby={`feed-tab-${tab}`}>
        <div className="feed-search"><Search aria-hidden="true" size={17} /><input ref={searchRef} type="search" name="q" autoComplete="off" aria-label="Search loaded posts" aria-keyshortcuts="/" placeholder={page === 'saved' ? 'Search bookmarks…' : 'Search Trump’s posts…'} value={query} onChange={e => setQuery(e.target.value)} />{query && <button className="icon-button" aria-label="Clear search" onClick={() => { setQuery(''); searchRef.current?.focus(); }}><X aria-hidden="true" size={15} /></button>}</div>
        {page === 'feed' && <div className="feed-filters" role="group" aria-label="Feed filters">{feedFilters.map(option => <button key={option} aria-pressed={filter === option} onClick={() => setFilter(option)}>{option}</button>)}<button className="guess-toggle" aria-pressed={guessMode} onClick={() => setGuessMode(value => !value)}>Guess the Score</button></div>}
        <div className="feed-status" role="status"><span><span className={loading ? 'status-dot pulsing' : 'status-dot'} />{cachedPage?.items.length ? `${shown.length} ${cachedFilter === 'claims' ? 'with claims' : 'high harm'}` : loading ? 'Loading posts…' : page === 'saved' ? `${shown.length} reviewed ${shown.length === 1 ? 'bookmark' : 'bookmarks'}` : `${done} reviewed ${done === 1 ? 'post' : 'posts'}`}</span></div>
        {page === 'feed' && stale && !error && <div className="partial-notice" role="status"><Info aria-hidden="true" size={15} />Showing recently saved posts while Truth Social is unavailable.</div>}
        {loadingFeed && !shown.length && (loadingCached || !posts.length) && <><Skeleton /><Skeleton /><Skeleton /></>}
        {error && !cachedPage?.items.length && <div className="feed-error" role="alert"><Info aria-hidden="true" size={24} /><h2>The feed could not be loaded</h2><p>You can still read posts saved in this browser while the feed is unavailable.</p><button className="secondary-button" onClick={() => load(!posts.length)}><RefreshCw aria-hidden="true" size={15} />Try again</button></div>}
        {failedCached && cachedFilter && <div className="partial-notice" role="status"><Info aria-hidden="true" size={15} />Earlier reviewed posts couldn’t be loaded.<button className="text-button" onClick={() => loadCachedFeed(cachedFilter)}>Retry</button></div>}
        {shown.map(post => <PostCard key={post.id} post={post} entries={entries} guessMode={page === 'feed' && guessMode} callback={editorial?.callbacks[post.id]} saved={!!saved[post.id]} onSave={() => toggleSave(post)} onDetails={(item, parent) => setDetails({ item, parent })} />)}
        {!loadingFeed && !error && !shown.length && <div className="empty-feed">{page === 'saved' ? <Bookmark aria-hidden="true" size={34} /> : query ? <Search aria-hidden="true" size={34} /> : <MessageCircle aria-hidden="true" size={34} />}<h2>{emptyTitle}</h2><p>{emptyText}</p></div>}
        {nextPage && page === 'feed' && <button className="load-more" disabled={loadingFeed} onClick={() => cachedFilter && cachedPage ? loadCachedFeed(cachedFilter, nextPage) : load()}>{loadingFeed ? <LoaderCircle aria-hidden="true" size={18} className="spin" /> : <ArrowDown aria-hidden="true" size={17} />}Load more posts</button>}
        {!nextPage && page === 'feed' && shown.length > 0 && !loadingFeed && <div className="end-of-feed">End of feed</div>}
        </div>
        </>}
        <footer className="feed-footer">Independent, AI-assisted reviews of public Truth Social posts.</footer>
      </main>
      <aside className="right-sidebar"><div className="right-sticky">
        <section className="signals-panel">
          <div className="panel-heading"><ShieldCheck aria-hidden="true" size={18} /><h2>Harm scale</h2></div>
          {([['none', 'Minimal'], ['low', 'Low'], ['medium', 'Moderate'], ['high', 'High'], ['critical', 'Critical']] as const).map(([level, label]) =>
            <div className="legend-row" key={level}>
              <span className="legend-dot" aria-hidden="true" style={{backgroundColor: `rgb(${severityPalette[level].rgb})`}} />
              <strong>{label}</strong>
            </div>)}
        </section>
      </div></aside>
    </div>
    <nav className="bottom-nav" aria-label="Mobile navigation"><a aria-label="Home" className={page === 'feed' ? 'selected' : ''} href="#home" onClick={revisitPage} aria-current={page === 'feed' ? 'page' : undefined}><Home aria-hidden="true" size={22} /><span>Home</span></a><a aria-label="Hall of Claims" className={page === 'rankings' ? 'selected' : ''} href="#hall-of-claims" onClick={revisitPage} aria-current={page === 'rankings' ? 'page' : undefined}><Trophy aria-hidden="true" size={22} /><span>Hall of Claims</span></a><a aria-label="Bookmarks" className={page === 'saved' ? 'selected' : ''} href="#saved" onClick={revisitPage} aria-current={page === 'saved' ? 'page' : undefined}><Bookmark aria-hidden="true" size={22} /><span>Saved</span></a><a aria-label="Weekly recap" className={page === 'recap' ? 'selected' : ''} href="#weekly-recap" onClick={revisitPage} aria-current={page === 'recap' ? 'page' : undefined}><CalendarDays aria-hidden="true" size={22} /><span>Recap</span></a></nav>
    {details && completedReview(detailsEntry?.result) && <ReviewDialog key={reviewKey(details.item, details.parent)} {...details} entry={detailsEntry} onClose={() => setDetails(null)} />}
    {about && <About onClose={() => setAbout(false)} />}
  </>;
}
function About({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useModal(ref);
  return <dialog className="about-dialog" ref={ref} aria-labelledby="about-title" onCancel={onClose} onClick={dismissOnBackdrop(onClose)}>
    <button className="icon-button about-close" onClick={onClose} aria-label="Close about"><X aria-hidden="true" size={21} /></button>
    <div className="about-icon"><ShieldCheck aria-hidden="true" size={30} /></div>
    <h2 id="about-title">TruthSorta’s methodology</h2>
    <p>TruthSorta is an independent reader of Donald Trump’s public Truth Social posts. It reviews the earliest 100 available comments on each post, skips routine acknowledgments and slogans, and displays substantive comments whose completed reviews identify harm.</p>
    <h3>The harm ledger</h3>
    <p>The harm score combines contextual risks such as coded hate, dog whistles, dehumanization, targeted harassment, and harmful campaigns with sourced findings about factual claims. Cited disputes start at 20 points and mixed claims at 10. Public stakes, matched evidence passages, and linked harm can raise the contribution. Minor errors are capped at five points, and each additional distinct claim receives half the previous weight.</p>
    <p>Presidential posts receive a separate 50% adjustment for authority and potential reach. Actual exposure is unknown. The combined score ranges from 0 to 100, and Critical begins at 70. The breakdown shows the content, factuality, and authority points separately.</p>
    <p>Yellow marks the lowest harm and supported claims. Red marks high severity, and orange marks the extreme end. Unresolved claims use slate. Passage outlines identify the kind of finding.</p>
    <h3>The fact-checking desk</h3>
    <p>AI reviews examine text, images when supported, and available context, using web searches to assess factual claims and coded meanings. Each finding explains its evidence and uncertainty. Repeated wording alone does not establish coordination, and a false claim alone does not establish deliberate deception.</p>
    <p>Presidential posts are checked for factual assertions and harmful language even when they use jokes, memes, or exaggeration. The review identifies who made a quoted claim and how the account shared it. Factuality points require cited evidence, and unresolved claims can still appear alongside the content harm assessment.</p>
    <h3>How the Christian teaching comparison works</h3>
    <p>The feature compares what a post or comment expresses with selected New Testament teachings about dignity, humility, mercy, service, and truthful speech. Open the comparison to read the relevant verses and how they apply.</p>
    <p>An item can show both alignment and tension. The comparison uses the item’s language and the saved review. Truthfulness comparisons require cited evidence that contradicts a consequential claim. Incidental errors and unresolved assertions do not qualify.</p>
    <p>Hall of Claims cards use satirical judgments about the reviewed wording and quote the World English Bible. Open the full review for each teaching and its application.</p>
    <h3>What stays on file</h3>
    <p>Completed reviews are saved across visits, with their check dates shown so readers can judge how current the evidence is. “Regrade saved scores” recalculates from existing evidence without new model or source checks, while “Recheck sources” requests a new review.</p>
    <button className="secondary-button about-regrade" onClick={() => { reviews.regradeAll(); onClose(); }}>Regrade saved scores</button>
    <p>The reader displays completed reviews. A completed search can leave a claim unverified when the available evidence does not settle it.</p>
    <div className="evidence-note"><Info aria-hidden="true" size={16} /><span>TruthSorta is not affiliated with Truth Social. You can use it without logging in, and it cannot post, like, or follow on your behalf.</span></div>
  </dialog>;
}
