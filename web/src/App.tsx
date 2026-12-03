import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type MouseEvent } from 'react';
import { ArrowDown, ArrowUpRight, Bookmark, CalendarDays, Check, ChevronDown, Heart, Home, Info, LoaderCircle, MessageCircle, RefreshCw, Repeat2, Search, Share2, ShieldCheck, Trophy, X } from 'lucide-react';
import { CardFacts, ReviewDialog } from './Assessment';
import { ActualTruth } from './ActualTruth';
import { fetchArchivedFeed, fetchArchivedPost, fetchEditorial, fetchFeed, fetchThread, reviewKey, reviews } from './api';
import { dismissOnBackdrop, modalTrigger, useModal } from './useModal';
import { ImageEvidence, Media } from './PostContent';
import { RankingsView } from './Rankings';
import { CallbackLink, WeeklyRecap } from './Editorial';
import { HarmGuess } from './HarmGuess';
import { CardActions, CardAuthor, CardOriginal, CardReading, CardScore, CardTargets, CardTeaching, identifiedTargets, itemSourceUrl } from './ReviewCard';
import { reviewedCommentHarm, routineReply } from './commentFilter';
import { completedReview, displayHarm, reviewReading } from './reviewStatus';
import { severityPalette } from './severity';
import type { ArchiveCallback, ArchivedFeed, ArchivedPost, ArchiveFilter, EditorialSnapshot, Post, ReviewEntry, Thread } from './types';

function count(n?: number) { return n == null ? '—' : Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 }).format(n); }
function ReaderReviewNotes({ item, kind, parent, entry, onOpen }: {
  item: Post; kind: 'post' | 'comment'; parent?: Post; entry?: ReviewEntry; onOpen: () => void;
}) {
  const review = entry?.result;
  const assessed = !!review && reviewReading(item, review).scoreState !== 'unavailable';
  return <footer className="rank-comment-review" aria-label={review ? 'TruthSorta review notes' : 'Card actions'}>
    {review && <>
      {assessed && <div className="rank-comment-record">
        <CardFacts entry={entry} />
        <CardTargets targets={identifiedTargets(item, review)} />
      </div>}
      {assessed && <ImageEvidence entry={entry} caption={item.content_text} compact />}
      {kind === 'comment' && <CardReading item={item} review={review} />}
      {assessed && <CardTeaching review={review} />}
    </>}
    <CardActions item={item} review={review} parent={parent} kind={kind} onOpen={onOpen} />
  </footer>;
}

function PostCard({ post, entries, saved, onSave, onDetails, guessMode = false, callback, archived = false }: {
  post: Post; entries: Map<string, ReviewEntry>; saved: boolean; onSave: () => void;
  onDetails: (item: Post, parent?: Post) => void; guessMode?: boolean; callback?: ArchiveCallback; archived?: boolean;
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
  const reading = guessMode ? reviewReading(post, review) : undefined;
  const guessingLevel = reading?.scoreState === 'assessed' ? displayHarm(review, reading)?.level : undefined;
  const concealed = guessMode && !revealed && !!fact;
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
  const replies = open ? (thread?.comments || []).map(comment => {
    const review = entries.get(reviewKey(comment, post));
    return {comment, review, score: reviewedCommentHarm(comment, review)?.score || 0};
  }) : [];
  const harmful = replies.filter(reply => reply.score > 0).sort((a, b) => b.score - a.score);
  const hidden = replies.filter(reply => completedReview(reply.review?.result) && !reply.score).length;
  const pending = replies.filter(({review}) => !completedReview(review?.result) && (!review || review.status === 'queued' || review.status === 'checking')).length;
  return <article className="post-card" data-testid="post-card" id={`post-${post.id}`}>
    <div className="post-body capture-card ranked-comment-card">
      <header className="rank-comment-header">
        <CardAuthor item={post} headingLevel={2} permalink={archived ? undefined : `#post-${post.id}`} />
        {!concealed && review && <CardScore item={post} review={review} onOpen={() => onDetails(post)} />}
      </header>
      <CardOriginal kind="post" item={post} entry={visibleEntry} />
      <Media post={post} entry={entry} hideHighlights={concealed} hideImageEvidence />
      <div className="post-actions">
        <button ref={threadToggle} className={open ? 'active-action' : ''} onClick={() => open ? setOpen(false) : loadThread()} aria-expanded={open} aria-controls={open ? threadID : undefined} aria-label={open ? 'Hide comments' : 'Show first 100 comments'}><MessageCircle aria-hidden="true" size={19} /><span>{count(post.replies_count)}</span></button>
        <span title="ReTruths on Truth Social"><Repeat2 aria-hidden="true" size={19} />{count(post.reblogs_count)}<span className="visually-hidden"> ReTruths on Truth Social</span></span>
        <span title="Likes on Truth Social"><Heart aria-hidden="true" size={19} />{count(post.favourites_count)}<span className="visually-hidden"> likes on Truth Social</span></span>
        <button onClick={onSave} className={saved ? 'saved' : ''} aria-pressed={saved} aria-label={saved ? 'Remove bookmark' : 'Bookmark post'}><Bookmark aria-hidden="true" size={18} fill={saved ? 'currentColor' : 'none'} /></button>
        <button onClick={share} aria-label="Copy post link">{copied ? <Check aria-hidden="true" size={18} /> : <Share2 aria-hidden="true" size={18} />}</button>
      </div>
      {copied && <span className="visually-hidden" role="status">Post link copied.</span>}
      <ReaderReviewNotes item={post} kind="post" entry={visibleEntry} onOpen={() => onDetails(post)} />
    </div>
    <aside className="post-notes" aria-label="Post annotations">
      {guessingLevel ? <HarmGuess postID={post.id} savedLevel={guessingLevel} revealed={revealed} onReveal={() => setRevealed(true)} />
        : concealed && <div className="score-game"><button className="secondary-button" onClick={() => setRevealed(true)}>Reveal review</button></div>}
      {!concealed && <>
        <ActualTruth post={post} entry={entry} compact />
        {callback && <CallbackLink callback={callback} />}
      </>}
    </aside>
    {open && <section id={threadID} className="thread" aria-label="Comments" data-testid="thread">
      <div className="thread-heading"><div><h3>Comments with identified harm <span>{harmful.length}</span></h3></div><button className="icon-button" onClick={() => {
        setOpen(false);
        threadToggle.current?.focus();
      }} aria-label="Collapse comments"><ChevronDown aria-hidden="true" size={19} className="rotate" /></button></div>
      {loading && <div className="thread-loading" role="status"><LoaderCircle aria-hidden="true" size={18} className="spin" />Loading comments…</div>}
      {error && <div className="thread-error" role="alert">Comments couldn’t be loaded.<button className="text-button" onClick={loadThread}>Try again</button></div>}
      {thread && <>
        <details className="thread-coverage">
          <summary>First 100 replies · Highest harm first</summary>
          <p>{thread.comments_fetched} retrieved · {thread.comments_skipped} routine replies skipped · {hidden} without identified harm</p>
        </details>
        {!thread.comments_coverage.complete && thread.comments_coverage.stop_reason !== 'comment_limit' && <div className="partial-notice"><Info aria-hidden="true" size={15} />Only part of this thread is available.</div>}
        {pending > 0 && <p className="empty-comments" role="status">Awaiting {pending} {pending === 1 ? 'review' : 'reviews'}.</p>}
        {!harmful.length && !pending && <div className="empty-comments">No reviewed comments with identified harm.</div>}
        {harmful.slice(0, visible).map(({comment, review}) => <Comment key={comment.id} item={comment} parent={post} entry={review} onOpen={() => onDetails(comment, post)} />)}
        {visible < harmful.length && <button className="more-comments" onClick={() => setVisible(v => Math.min(v + 20, 100))}>Show {Math.min(20, harmful.length - visible)} more comments<ChevronDown aria-hidden="true" size={16} /></button>}
      </>}
    </section>}
  </article>;
}
function Comment({ item, parent, entry, onOpen }: { item: Post; parent: Post; entry?: ReviewEntry; onOpen: () => void }) {
  return <article className="comment capture-card ranked-comment-card" data-testid="comment">
    <header className="rank-comment-header">
      <CardAuthor item={item} headingLevel={4} />
      {entry?.result && <CardScore item={item} review={entry.result} onOpen={onOpen} />}
    </header>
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
const scale = [
  ['none', 'Minimal', '0–9'], ['low', 'Low', '10–24'], ['medium', 'Moderate', '25–44'],
  ['high', 'High', '45–69'], ['critical', 'Critical', '70–100'],
] as const;
const wordmark = <span className="brand-wordmark">Truth<span>Sorta</span><sup aria-hidden="true">*</sup></span>;
const pageNames = {feed: 'Trump’s posts', archive: 'Archived post', saved: 'Bookmarks', rankings: 'Hall of Claims', recap: 'Weekly recap'};

type ReaderPage = 'feed' | 'saved' | 'rankings' | 'recap' | 'archive';
const navigation = [
  {page: 'feed', href: '#home', label: 'Home', Icon: Home},
  {page: 'rankings', href: '#hall-of-claims', label: pageNames.rankings, Icon: Trophy},
  {page: 'recap', href: '#weekly-recap', label: pageNames.recap, Icon: CalendarDays},
  {page: 'saved', href: '#saved', label: pageNames.saved, Icon: Bookmark},
] as const;

function PageLinks({ page, onVisit, bookmarks, mobile = false }: {
  page: ReaderPage; onVisit: (event: MouseEvent<HTMLAnchorElement>) => void; bookmarks: number; mobile?: boolean;
}) {
  return navigation.map(({page: destination, href, label, Icon}) => {
    const selected = destination === page;
    return <a key={destination} href={href} onClick={onVisit} aria-label={label} aria-current={selected ? 'page' : undefined}
      className={`${mobile ? '' : 'nav-item'}${selected ? ' selected' : ''}`.trim()}>
      <Icon aria-hidden="true" size={mobile ? 22 : 23} fill={selected && (destination === 'feed' || destination === 'saved') ? 'currentColor' : 'none'} />
      <span>{label}</span>{!mobile && destination === 'saved' && bookmarks > 0 && <small>{bookmarks}</small>}
    </a>;
  });
}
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
    const level = displayHarm(review, reviewReading(post, review))?.level;
    return level === 'high' || level === 'critical';
  });
  const done = scored.length;
  const archived = archive?.post;
  const detailsEntry = details ? entries.get(reviewKey(details.item, details.parent)) : undefined;
  const refining = !!query.trim() || tab === 'media';
  const nextPage = cachedFilter && cachedPage ? cachedPage.next_cursor : cursor;
  const loadingFeed = page === 'feed' && (loading || loadingCached);
  const feedError = page === 'feed' && error && !cachedPage?.items.length;
  const bookmarkCount = Object.keys(saved).length;
  const savedPending = page === 'saved' && Object.values(saved).some(post => {
    const entry = entries.get(reviewKey(post));
    return !entry || entry.status === 'checking' || entry.status === 'queued';
  });
  const noMatches = refining || done > 0 || !!cachedPage?.items.length;
  const emptyTitle = page === 'saved' ? !bookmarkCount ? 'No bookmarks yet' : refining ? 'No matching bookmarks' : 'No reviewed bookmarks to show' :
    noMatches ? (cachedFilter === 'claims' && !refining ? 'No reviewed posts with claims' : 'No matching scored posts') :
    'No completed reviews to show';
  const emptyText = page === 'saved' && bookmarkCount && !refining ? 'The saved posts have no completed review available.' : null;
  const reviewedCount = refining ? shown.length : done;
  const awaiting = page === 'feed' && !done ? posts.filter(post => {
    const entry = entries.get(reviewKey(post));
    return entry?.status === 'queued' || entry?.status === 'checking';
  }).length : 0;
  let status = '';
  if (page === 'saved') {
    if (shown.length) status = `${shown.length} reviewed ${shown.length === 1 ? 'bookmark' : 'bookmarks'}`;
    else if (savedPending) status = 'Checking saved reviews…';
  } else if (loadingFeed && !shown.length) status = 'Loading posts…';
  else if (cachedPage?.items.length) status = `${shown.length} ${cachedFilter === 'claims' ? 'with claims' : 'high harm'}`;
  else if (awaiting) status = `${awaiting} ${awaiting === 1 ? 'post' : 'posts'} awaiting review`;
  else if (reviewedCount) status = `${reviewedCount} reviewed ${reviewedCount === 1 ? 'post' : 'posts'}`;
  return <>
    <a className="skip-link" href="#main-content" onClick={event => {
      event.preventDefault();
      mainRef.current?.focus({ preventScroll: true });
      window.scrollTo(0, 0);
    }}>Skip to main content</a>
    <div className={`app-layout ${page === 'feed' || page === 'archive' || page === 'saved' ? 'wide-reader' : ''}`}>
      <aside className="left-sidebar"><div className="left-top"><a href="#home" className="brand" onClick={revisitPage} aria-label="TruthSorta home">{wordmark}</a><nav aria-label="Main navigation">
        <PageLinks page={page} onVisit={revisitPage} bookmarks={bookmarkCount} />
        <button className="nav-item" aria-haspopup="dialog" onClick={modalTrigger(() => setAbout(true))}><ShieldCheck aria-hidden="true" size={23} /><span>About the scores</span></button>
      </nav></div></aside>
      <main ref={mainRef} id="main-content" className="feed-column" tabIndex={-1}>
        <header className="feed-header">
          <div className="feed-page">
            {page !== 'feed' && <img className="mobile-logo" src="/brand/truthsorta-mark.svg" alt="TruthSorta" />}
            <div className="feed-page-title">
              <h1>{page === 'feed' ? <><span className="home-page-name">{pageNames.feed}</span>{wordmark}</> : pageNames[page]}</h1>
              {(page === 'feed' || page === 'saved') && <p className="feed-status" role="status">{status}</p>}
            </div>
          </div>
          <div className="feed-header-actions">{page === 'feed' && <button className="icon-button" onClick={() => { void load(true); void loadEditorial(true); if (cachedFilter) void loadCachedFeed(cachedFilter); }} disabled={loadingFeed} aria-label="Refresh feed" title="Refresh feed"><RefreshCw aria-hidden="true" size={18} className={loadingFeed ? 'spin' : ''} /></button>}<button className="icon-button mobile-about" aria-haspopup="dialog" onClick={modalTrigger(() => setAbout(true))} aria-label="About the scores" title="About the scores"><Info aria-hidden="true" size={20} /></button></div>
        </header>
        {page === 'rankings' && <RankingsView entries={entries} callbacks={editorial?.callbacks} onDetails={(item, parent) => setDetails({item, parent})} />}
        {page === 'recap' && <WeeklyRecap data={editorial} error={editorialError} onRetry={() => loadEditorial(true)} />}
        {postID && <section aria-label="Saved post from the archive">
          {archive?.id !== postID ? <div className="thread-loading" role="status"><LoaderCircle aria-hidden="true" size={18} className="spin" />Opening the saved post…</div> :
            archived && completedReview(entries.get(reviewKey(archived.item))?.result) ?
              <PostCard key={postID} post={archived.item} entries={entries} callback={editorial?.callbacks[postID]} archived
                saved={!!saved[postID]} onSave={() => toggleSave(archived.item)} onDetails={(item, parent) => setDetails({item, parent})} /> :
              <div className="empty-feed"><h2>Archived post unavailable</h2><a className="secondary-button" href="#home">Browse posts</a></div>}
        </section>}
        {(page === 'feed' || page === 'saved') && <>
        <div className="feed-toolbar">
        <div className="feed-browse"><div className="feed-tabs" role="tablist" aria-label="Post type">{postTypes.map(([type, label]) =>
          <button key={type} id={`feed-tab-${type}`} role="tab" aria-selected={tab === type} aria-controls="feed-results" tabIndex={tab === type ? 0 : -1}
            className={tab === type ? 'active' : ''} onClick={() => setTab(type)} onKeyDown={event => {
              if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
              event.preventDefault();
              const next = event.key === 'Home' ? 'all' : event.key === 'End' ? 'media' : type === 'all' ? 'media' : 'all';
              setTab(next);
              document.getElementById(`feed-tab-${next}`)?.focus();
            }}>{label}</button>)}</div>
        <div className="feed-search"><Search aria-hidden="true" size={17} /><input ref={searchRef} type="search" name="q" autoComplete="off" aria-label="Search loaded posts" aria-keyshortcuts="/" placeholder={page === 'saved' ? 'Search bookmarks' : 'Search posts'} value={query} onChange={e => setQuery(e.target.value)} />{query && <button className="icon-button" aria-label="Clear search" onClick={() => { setQuery(''); searchRef.current?.focus(); }}><X aria-hidden="true" size={15} /></button>}</div></div>
        {page === 'feed' && <div className="feed-selection">
          <div className="feed-filters" role="group" aria-label="Feed filters">{feedFilters.map(option => <button key={option} aria-label={option} aria-pressed={filter === option} onClick={() => setFilter(option)}>{option === 'Has Claims' ? 'Claims' : option}</button>)}</div>
          <button className="guess-toggle" aria-pressed={guessMode} onClick={() => setGuessMode(value => !value)}>Guess the Score</button>
        </div>}
        </div>
        <div id="feed-results" role="tabpanel" aria-labelledby={`feed-tab-${tab}`}>
        {page === 'feed' && stale && !error && <div className="partial-notice" role="status"><Info aria-hidden="true" size={15} />Showing recently saved posts while Truth Social is unavailable.</div>}
        {loadingFeed && !shown.length && (loadingCached || !posts.length) && <><Skeleton /><Skeleton /><Skeleton /></>}
        {feedError && <div className="feed-error" role="alert"><Info aria-hidden="true" size={24} /><h2>The feed could not be loaded</h2><button className="secondary-button" onClick={() => load(!posts.length)}><RefreshCw aria-hidden="true" size={15} />Try again</button>{bookmarkCount > 0 && <a className="text-button" href="#saved">Open bookmarks</a>}</div>}
        {failedCached && cachedFilter && <div className="partial-notice" role="status"><Info aria-hidden="true" size={15} />Earlier reviewed posts couldn’t be loaded.<button className="text-button" onClick={() => loadCachedFeed(cachedFilter)}>Retry</button></div>}
        {shown.map(post => <PostCard key={post.id} post={post} entries={entries} guessMode={page === 'feed' && guessMode} callback={editorial?.callbacks[post.id]} saved={!!saved[post.id]} onSave={() => toggleSave(post)} onDetails={(item, parent) => setDetails({ item, parent })} />)}
        {!loadingFeed && !feedError && !savedPending && !shown.length && <div className="empty-feed">
          <h2>{emptyTitle}</h2>{emptyText && <p>{emptyText}</p>}
          {refining ? <button className="secondary-button" onClick={() => { setQuery(''); setTab('all'); }}>Clear filters</button> :
            page === 'saved' ? <a className="secondary-button" href="#home">Browse posts</a> :
            done > 0 && filter !== 'Reviewed' ? <button className="secondary-button" onClick={() => setFilter('Reviewed')}>Show reviewed posts</button> : null}
        </div>}
        {nextPage && page === 'feed' && <button className="load-more" disabled={loadingFeed} onClick={() => cachedFilter && cachedPage ? loadCachedFeed(cachedFilter, nextPage) : load()}>{loadingFeed ? <LoaderCircle aria-hidden="true" size={18} className="spin" /> : <ArrowDown aria-hidden="true" size={17} />}Load more posts</button>}
        </div>
        </>}
      </main>
    </div>
    <nav className="bottom-nav" aria-label="Mobile navigation"><PageLinks page={page} onVisit={revisitPage} bookmarks={bookmarkCount} mobile /></nav>
    {details && completedReview(detailsEntry?.result) && <ReviewDialog key={reviewKey(details.item, details.parent)} {...details} entry={detailsEntry} onClose={() => setDetails(null)} />}
    {about && <About onClose={() => setAbout(false)} />}
  </>;
}
function About({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useModal(ref);
  return <dialog className="about-dialog" ref={ref} aria-labelledby="about-title" onCancel={onClose} onClick={dismissOnBackdrop(onClose)}>
    <button className="icon-button about-close" onClick={onClose} aria-label="Close about"><X aria-hidden="true" size={21} /></button>
    <h2 id="about-title">About the scores</h2>
    <p>TruthSorta uses AI to review Donald Trump’s public posts and replies. Each review shows the wording, its sources and what they establish.</p>
    <h3>Harm scale</h3>
    <ul className="about-scale">{scale.map(([level, label, range]) => <li key={level}>
      <i aria-hidden="true" style={{backgroundColor: `rgb(${severityPalette[level].rgb})`}} /><strong>{label}</strong><span>{range}</span>
    </li>)}</ul>
    <details className="about-section"><summary>How the score is calculated</summary>
      <p>The score combines harm in the wording or images with the risk of misleading claims. Cited disputes start at 20 points and mixed claims at 10. Public stakes, matching passages and related harm can raise those points. Minor errors are capped at five. Each additional distinct claim carries half the previous weight.</p>
      <p>Presidential authority adds a separate 50% adjustment for potential reach. Actual exposure is unknown. The total is capped at 100.</p>
    </details>
    <details className="about-section"><summary>Evidence and comment selection</summary>
      <p>Reviews check who made each claim, including quotations in memes, and compare it with available sources. An inconclusive search leaves the claim unverified. Claims about intent or coordination require evidence.</p>
      <p>Opening a thread checks its first 100 available replies, skips routine acknowledgments and shows reviewed comments with identified harm. Highlighted passages link to their findings.</p>
    </details>
    <details className="about-section"><summary>Christian teaching</summary>
      <p>The comparison links the reviewed words or images to New Testament teachings about mercy, humility, dignity, service and truth. A post can express both agreement and tension. Factual comparisons require a consequential claim and sources showing what it gets wrong or leaves out.</p>
      <p>“White Jesus says” gives a satirical judgment on the wording. The linked verses use the World English Bible Classic.</p>
    </details>
    <details className="about-section"><summary>Saved reviews</summary>
      <p>Each review keeps its source-check date. Regrading recalculates scores from saved evidence. “Recheck sources” on an individual review requests a fresh check.</p>
      <button className="secondary-button about-regrade" onClick={() => { reviews.regradeAll(); onClose(); }}>Regrade saved scores</button>
    </details>
    <p className="about-source">TruthSorta is independent of Truth Social. No account is required. <a href="https://truthsocial.com/@realDonaldTrump" target="_blank" rel="noreferrer">Trump’s profile<ArrowUpRight aria-hidden="true" size={14} /></a></p>
  </dialog>;
}
