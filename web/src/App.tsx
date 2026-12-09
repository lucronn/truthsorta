import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import { ArrowDown, ArrowUpRight, Bookmark, CalendarDays, Check, ChevronDown, Dice5, Home, Info, LoaderCircle, MessageCircle, RefreshCw, Search, ShieldCheck, Trophy, X } from 'lucide-react';
import { ReviewDialog, type ReviewSection } from './Assessment';
import { fetchArchivedComment, fetchArchivedPost, fetchEditorial, fetchFeed, fetchThread, reviewKey, reviews } from './api';
import { dismissOnBackdrop, modalTrigger, useModal } from './useModal';
import { RankingsView } from './Rankings';
import { WeeklyRecap } from './Editorial';
import { HarmGuess } from './HarmGuess';
import { CardAuthor, CardOriginal, CardReview, CardScore } from './ReviewCard';
import { reviewedCommentHarm, routineReply } from './commentFilter';
import { completedReview, displayHarm, reviewReading } from './reviewStatus';
import { severityInk } from './severity';
import { listHash, readerRoute, reviewHash, type FeedView, type ReaderPage } from './readerLinks';
import { useReaderHistory } from './useReaderHistory';
import { useBookmarks } from './useBookmarks';
import { matchesRecentPost, useArchiveFeed } from './useArchiveFeed';
import type { ArchivedPost, EditorialSnapshot, Level, Post, RankingContext, ReviewEntry, Thread } from './types';

type OpenReview = (item: Post, parent?: Post, ranking?: RankingContext, section?: ReviewSection) => void;

function count(n?: number) { return n == null ? '—' : Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 }).format(n); }
function PostCard({ post, entries, saved, onSave, onDetails, guessMode = false, guessingLevel, archived = false, bookmarkNote, onRetry }: {
  post: Post; entries: Map<string, ReviewEntry>; saved: boolean; onSave: () => void;
  onDetails: OpenReview; guessMode?: boolean; guessingLevel?: Level; archived?: boolean; bookmarkNote?: string; onRetry?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [thread, setThread] = useState<Thread | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [visible, setVisible] = useState(10);
  const [revealed, setRevealed] = useState(false);
  const threadPending = useRef(false);
  const threadToggle = useRef<HTMLButtonElement>(null);
  const threadID = useId();
  const entry = entries.get(reviewKey(post));
  const review = entry?.result;
  const fact = review?.fact_check;
  const concealed = guessMode && !revealed && !!fact;
  const visibleEntry = concealed ? undefined : entry;
  useEffect(() => {
    if (!guessMode) setRevealed(false);
  }, [guessMode]);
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
  const replies = open ? (thread?.comments || []).map(comment => {
    const review = entries.get(reviewKey(comment, post));
    return {comment, review, score: reviewedCommentHarm(comment, review)?.score || 0};
  }) : [];
  const harmful = replies.filter(reply => reply.score > 0).sort((a, b) => b.score - a.score);
  const reviewed = replies.filter(reply => completedReview(reply.review?.result)).length;
  const hidden = reviewed - harmful.length;
  const pending = replies.filter(({review}) => !completedReview(review?.result) && (!review || review.status === 'queued' || review.status === 'checking')).length;
  const unavailable = replies.length - reviewed - pending;
  const complete = !!thread && replies.length > 0 && reviewed === replies.length;
  return <article className="post-card" data-testid="post-card" id={`post-${post.id}`} tabIndex={-1}>
    <div className="post-body capture-card ranked-comment-card">
      <header className="rank-comment-header">
        <CardAuthor item={post} headingLevel={2} permalink={archived ? undefined : `#post-${post.id}`} />
        {!concealed && completedReview(review) && <CardScore item={post} review={review} onOpen={section => onDetails(post, undefined, undefined, section)} />}
      </header>
      <CardOriginal kind="post" item={post} entry={entry} hideHighlights={concealed} />
      {bookmarkNote && <p className="bookmark-note" role="status">{bookmarkNote}{onRetry && <button className="text-button" onClick={onRetry}>Retry</button>}</p>}
      <CardReview item={post} kind="post" entry={completedReview(visibleEntry?.result) ? visibleEntry : undefined} onOpen={section => onDetails(post, undefined, undefined, section)}>
        <div className="post-actions">
          <button ref={threadToggle} className={open ? 'active-action' : ''} onClick={() => open ? setOpen(false) : loadThread()} aria-expanded={open} aria-controls={open ? threadID : undefined} aria-label={open ? 'Hide comments' : 'Show first 100 comments'}
            aria-description={post.replies_count == null ? undefined : `${post.replies_count.toLocaleString()} ${post.replies_count === 1 ? 'reply' : 'replies'} on Truth Social`}>
            <MessageCircle aria-hidden="true" size={15} />{count(post.replies_count)}
          </button>
          <button onClick={onSave} className={saved ? 'bookmark-action saved' : 'bookmark-action'} aria-pressed={saved} aria-label={saved ? 'Remove bookmark' : 'Bookmark post'}><Bookmark aria-hidden="true" size={16} fill={saved ? 'currentColor' : 'none'} /></button>
        </div>
      </CardReview>
    </div>
    {guessingLevel ? <HarmGuess postID={post.id} savedLevel={guessingLevel} revealed={revealed} onReveal={() => setRevealed(true)} />
      : concealed && <div className="score-game"><button className="secondary-button" onClick={() => setRevealed(true)}>Reveal review</button></div>}
    {open && <section id={threadID} className="thread" aria-label="Comments" data-testid="thread">
      <div className="thread-heading"><div><h3>{complete || harmful.length ? <>Comments with identified harm <span>{harmful.length}</span></> : 'Comment reviews'}</h3>
        {thread && <p role="status">{replies.length ? `${reviewed} of ${replies.length} eligible replies reviewed` : 'No eligible replies in this sample.'}{unavailable > 0 && ` · ${unavailable} unavailable`}</p>}
      </div><button className="icon-button" onClick={() => {
        setOpen(false);
        threadToggle.current?.focus();
      }} aria-label="Collapse comments"><ChevronDown aria-hidden="true" size={19} className="rotate" /></button></div>
      {loading && <div className="thread-loading" role="status"><LoaderCircle aria-hidden="true" size={18} className="spin" />Loading comments…</div>}
      {error && <div className="thread-error" role="alert">Comments couldn’t be loaded.<button className="text-button" onClick={loadThread}>Try again</button></div>}
      {thread && <>
        <details className="thread-coverage">
          <summary>First 100 replies · Highest harm first</summary>
          {post.replies_count != null && <p>{post.replies_count.toLocaleString()} {post.replies_count === 1 ? 'reply' : 'replies'} on Truth Social</p>}
          <p>{thread.comments_fetched} retrieved · {thread.comments_skipped} routine replies skipped · {hidden} without identified harm</p>
        </details>
        {!thread.comments_coverage.complete && thread.comments_coverage.stop_reason !== 'comment_limit' && <div className="partial-notice"><Info aria-hidden="true" size={15} />Only part of this thread is available.</div>}
        {harmful.slice(0, visible).map(({comment, review}) => <Comment key={comment.id} item={comment} parent={post} entry={review} onOpen={section => onDetails(comment, post, undefined, section)} />)}
        {visible < harmful.length && <button className="more-comments" onClick={() => setVisible(v => Math.min(v + 20, 100))}>Show {Math.min(20, harmful.length - visible)} more comments<ChevronDown aria-hidden="true" size={16} /></button>}
      </>}
    </section>}
  </article>;
}
function Comment({ item, parent, entry, onOpen }: { item: Post; parent: Post; entry?: ReviewEntry; onOpen: (section: ReviewSection) => void }) {
  return <article className="comment capture-card ranked-comment-card" id={`comment-${item.id}`} tabIndex={-1} data-testid="comment">
    <header className="rank-comment-header">
      <CardAuthor item={item} headingLevel={4} />
      {entry?.result && <CardScore item={item} review={entry.result} onOpen={onOpen} />}
    </header>
    <CardOriginal kind="comment" item={item} entry={entry} />
    <CardReview item={item} kind="comment" parent={parent} entry={entry} onOpen={onOpen} />
  </article>;
}
function Skeleton() { return <div className="post-skeleton" aria-label="Loading posts"><div><i /><span /></div><b /><b /><b className="short" /><section /></div>; }
const feedFilters = [['claims', 'Has Claims'], ['reviewed', 'Reviewed'], ['high_harm', 'High Harm']] as const;
const postTypes = [['all', 'Posts'], ['media', 'Media']] as const;
const scale = [
  ['none', 'Minimal', '0–9'], ['low', 'Low', '10–24'], ['medium', 'Moderate', '25–44'],
  ['high', 'High', '45–69'], ['critical', 'Critical', '70–100'],
] as const;
const wordmark = <span className="brand-wordmark">Truth<span>Sorta</span><sup aria-hidden="true">*</sup></span>;
const pageNames = {feed: 'Trump’s posts', archive: 'Archived post', saved: 'Bookmarks', rankings: 'Hall of Claims', recap: 'Weekly recap'};

const navigation = [
  {page: 'feed', href: '#home', label: 'Home', Icon: Home},
  {page: 'rankings', href: '#hall-of-claims', label: pageNames.rankings, Icon: Trophy},
  {page: 'recap', href: '#weekly-recap', label: pageNames.recap, Icon: CalendarDays},
  {page: 'saved', href: '#saved', label: pageNames.saved, Icon: Bookmark},
] as const;

function PageLinks({ page, visits, bookmarks, mobile = false }: {
  page: ReaderPage; visits: Partial<Record<ReaderPage, string>>; bookmarks: number; mobile?: boolean;
}) {
  return navigation.map(({page: destination, href, label, Icon}) => {
    const selected = destination === page;
    return <a key={destination} href={visits[destination] || href} aria-label={label} aria-current={selected ? 'page' : undefined}
      className={`${mobile ? '' : 'nav-item'}${selected ? ' selected' : ''}`.trim()}>
      <Icon aria-hidden="true" size={mobile ? 22 : 23} fill={selected && (destination === 'feed' || destination === 'saved') ? 'currentColor' : 'none'} />
      <span>{label}</span>{!mobile && destination === 'saved' && bookmarks > 0 && <small>{bookmarks}</small>}
    </a>;
  });
}

function GuessToggle({ active, onToggle }: { active: boolean; onToggle: () => void }) {
  const Icon = active ? Check : Dice5;
  return <button type="button" className="guess-toggle" aria-label="Guess the Score" aria-pressed={active} onClick={onToggle}>
    <Icon size={17} aria-hidden="true" /><span>Guess<span className="guess-full-label"> the Score</span></span>
  </button>;
}
type ReviewDetail = {item: Post; parent?: Post; rankingContext?: RankingContext; section?: ReviewSection};
type ArchiveItem = ArchivedPost & {parent?: Post};

export default function App() {
  const mainRef = useRef<HTMLElement>(null);
  const {visit, navigate} = useReaderHistory(mainRef);
  const route = readerRoute(visit.hash);
  const openedReviews = useRef(new Map<string, ReviewDetail>());
  const opened = visit.background ? openedReviews.current.get(visit.background + visit.hash) : undefined;
  const baseHash = opened ? visit.background! : visit.hash;
  const {page, view, postID, commentID} = readerRoute(baseHash);
  const visitedPages = useRef<Partial<Record<ReaderPage, string>>>(history.state?.readerVisits || {});
  if (page !== 'archive') visitedPages.current[page] = baseHash;
  useEffect(() => { history.replaceState({...history.state, readerVisits: visitedPages.current}, ''); }, [baseHash]);
  const {filter, query, media, game: guessMode} = view;
  const tab = media ? 'media' : 'all';
  function setView(update: Partial<FeedView>) {
    if (page === 'feed' || page === 'saved') navigate(listHash(page, {...view, ...update}), 'controls');
  }
  const toggleGuessMode = () => setView({game: !guessMode});
  const [posts, setPosts] = useState<Post[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(page === 'feed');
  const [error, setError] = useState(false);
  const [stale, setStale] = useState(false);
  const [editorial, setEditorial] = useState<EditorialSnapshot | null>(null);
  const [editorialError, setEditorialError] = useState(false);
  const [archives, setArchives] = useState<Record<string, ArchiveItem | null>>({});
  const archiveRequests = useRef(new Set<string>());
  const editorialPending = useRef(false);
  const editorialFetchedAt = useRef(0);
  const archiveFeed = useArchiveFeed(page === 'feed', view);
  const [about, setAbout] = useState(false);
  const entries = useSyncExternalStore(reviews.subscribe, reviews.snapshot);
  const bookmarks = useBookmarks(page === 'saved', entries);
  const saved = bookmarks.saved;
  const archivedBookmark = postID && !commentID ? saved[postID] : undefined;
  useEffect(() => {
    if (archivedBookmark?.review && !completedReview(reviews.snapshot().get(reviewKey(archivedBookmark.item))?.result)) {
      reviews.seed(archivedBookmark.item, undefined, archivedBookmark.review);
    }
  }, [archivedBookmark]);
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
      setCursor(response.next_cursor);
      setStale(previous => !!response.stale || (!reset && previous));
      valid.forEach(post => reviews.enqueue(post));
    } catch { setError(true); }
    finally { loadingRef.current = false; setLoading(false); }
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
  const needsEditorial = page === 'rankings' || page === 'recap' || !!(route.section && !route.commentID);
  useEffect(() => { if (needsEditorial) void loadEditorial(); }, [needsEditorial]);
  const archiveKey = postID ? [postID, commentID].filter(Boolean).join('/') : '';
  async function loadArchive() {
    if (!postID || archiveRequests.current.has(archiveKey)) return;
    archiveRequests.current.add(archiveKey);
    try {
      const record: ArchiveItem = commentID ? await fetchArchivedComment(postID, commentID) : await fetchArchivedPost(postID);
      reviews.seed(record.item, record.parent, record.review);
      setArchives(previous => ({...previous, [archiveKey]: record}));
    } catch { setArchives(previous => ({...previous, [archiveKey]: null})); }
    finally { archiveRequests.current.delete(archiveKey); }
  }
  useEffect(() => { if (archiveKey && !archives[archiveKey]) void loadArchive(); }, [archiveKey]);
  useEffect(() => { if (page === 'feed' && !initial.current) { initial.current = true; void load(true); } }, [page]);
  useEffect(() => { setAbout(false); }, [baseHash]);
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
  function showReview(item: Post, parent?: Post, rankingContext?: RankingContext, section: ReviewSection = 'overview') {
    // A legacy Hall row without its parent can still be read in the originating list.
    const hash = rankingContext?.category === 'commenters' && !parent
      ? baseHash + (baseHash.includes('?') ? '&' : '?') + 'reply=' + encodeURIComponent(item.id)
      : reviewHash(parent?.id || item.id, parent ? item.id : undefined, section);
    openedReviews.current.set((baseHash || '#home') + hash, {item, parent, rankingContext, section});
    navigate(hash, 'review');
  }
  function closeReview() {
    if (history.state?.readerBackground) history.back();
    else navigate(visit.hash.split('?')[0], 'controls');
  }

  const networkArchive = archives[archiveKey];
  const archived: ArchiveItem | null | undefined = networkArchive || (archivedBookmark?.review ?
    {item: archivedBookmark.item, review: archivedBookmark.review} : networkArchive);
  const details: ReviewDetail | undefined = opened || (route.section && archived ? {...archived, section: route.section} : undefined);
  const detailsEntry = details ? entries.get(reviewKey(details.item, details.parent)) : undefined;
  const refining = !!query.trim() || media;
  const bookmarkCount = Object.keys(saved).length;
  useEffect(() => {
    if (page === 'saved' && !bookmarkCount && refining) setView({query: '', media: false});
  }, [page, bookmarkCount, refining]);
  const cachedPage = archiveFeed.result;
  const loadedPosts = new Map<string, Post>();
  if (page === 'feed') {
    for (const row of cachedPage?.items || []) {
      if (completedReview(entries.get(reviewKey(row.item))?.result)) loadedPosts.set(row.item.id, row.item);
    }
    for (const item of posts) {
      if (!loadedPosts.has(item.id) && matchesRecentPost(item, entries.get(reviewKey(item)), view)) loadedPosts.set(item.id, item);
    }
  }
  const shown = page === 'saved' ? Object.values(saved).map(row => row.item).filter(post =>
    (!media || post.media_attachments.length > 0) && post.content_text.toLowerCase().includes(query.trim().toLowerCase())) :
    [...loadedPosts.values()].sort((a, b) => b.id.length - a.id.length || b.id.localeCompare(a.id));
  const playable = new Map<string, Level>();
  if (guessMode) for (const item of shown) {
    const review = entries.get(reviewKey(item))?.result;
    const reading = reviewReading(item, review);
    const level = reading.scoreState === 'assessed' && displayHarm(review, reading)?.level;
    if (level) playable.set(item.id, level);
  }
  const moreRecent = !!cursor && !!cachedPage && !cachedPage.items.length && !refining;
  const nextPage = cachedPage?.next_cursor || moreRecent;
  const loadingFeed = page === 'feed' && (archiveFeed.loading || loading && !refining && !cachedPage?.items.length);
  const feedError = page === 'feed' && error && (!refining || archiveFeed.failed) && !cachedPage?.items.length && !shown.length;
  const done = posts.some(post => completedReview(entries.get(reviewKey(post))?.result));
  const emptyTitle = page === 'saved' ? bookmarkCount ? 'No matching bookmarks' : 'No bookmarks yet' :
    refining ? 'No matching reviewed posts' : done && filter === 'claims' ? 'No scored posts with claims' : 'No completed reviews to show';
  const status = page === 'saved' ? (bookmarkCount ? (refining ? shown.length + ' of ' + bookmarkCount + ' bookmarks' :
    bookmarkCount + (bookmarkCount === 1 ? ' bookmark' : ' bookmarks') + ' on this device') : 'Saved on this device') :
    loadingFeed && !shown.length ? 'Loading posts…' : guessMode ? playable.size + ' playable · ' + shown.length + ' shown' :
    shown.length + (shown.length === 1 ? ' reviewed post' : ' reviewed posts') + ' shown';
  function renderPost(post: Post) {
    const bookmark = page === 'saved' ? saved[post.id] : undefined;
    const check = bookmarks.checks[post.id];
    let note: string | undefined;
    if (bookmark && (check === 'unavailable' || check === 'missing')) {
      const date = bookmark.review?.fact_check?.checked_at;
      note = date ? 'Saved review · checked ' + new Date(date).toLocaleDateString(undefined, {dateStyle: 'medium'}) :
        check === 'missing' ? 'No completed review available.' : 'Saved text · Review unavailable.';
    }
    return <PostCard key={post.id} post={post} entries={entries} saved={!!saved[post.id]} onSave={() => bookmarks.toggle(post)}
      guessMode={guessMode} guessingLevel={playable.get(post.id)} onDetails={showReview}
      bookmarkNote={note} onRetry={bookmark && note ? () => void bookmarks.check(bookmark) : undefined} />;
  }
  return <>
    <a className="skip-link" href="#main-content" onClick={event => {
      event.preventDefault();
      mainRef.current?.focus({ preventScroll: true });
      window.scrollTo(0, 0);
    }}>Skip to main content</a>
    <div className="app-layout">
      <aside className="left-sidebar"><div className="left-top"><a href={visitedPages.current.feed || '#home'} className="brand" aria-label="TruthSorta home">{wordmark}</a><nav aria-label="Main navigation">
        <PageLinks page={page} visits={visitedPages.current} bookmarks={bookmarkCount} />
        <button className="nav-item" aria-haspopup="dialog" onClick={modalTrigger(() => setAbout(true))}><ShieldCheck aria-hidden="true" size={23} /><span>About the scores</span></button>
      </nav>{page === 'feed' && <div className="sidebar-game"><GuessToggle active={guessMode} onToggle={toggleGuessMode} /></div>}</div></aside>
      <main ref={mainRef} id="main-content" className="feed-column" tabIndex={-1}>
        <header className="feed-header">
          <div className="feed-page">
            {page !== 'feed' && <img className="mobile-logo" src="/brand/truthsorta-mark.svg" alt="TruthSorta" />}
            <div className="feed-page-title">
              <h1>{page === 'feed' ? <><span className="home-page-name">{pageNames.feed}</span>{wordmark}</> : commentID ? 'Archived reply' : pageNames[page]}</h1>
              {(page === 'feed' || page === 'saved') && <p className="feed-status" role="status">{status}</p>}
            </div>
          </div>
          <div className="feed-header-actions">{page === 'feed' && <>
            <GuessToggle active={guessMode} onToggle={toggleGuessMode} />
            <button className="icon-button" onClick={() => { void load(true); void loadEditorial(true); void archiveFeed.load(); }} disabled={loadingFeed} aria-label="Refresh feed" title="Refresh feed"><RefreshCw aria-hidden="true" size={18} className={loadingFeed ? 'spin' : ''} /></button>
          </>}<button className="icon-button mobile-about" aria-haspopup="dialog" onClick={modalTrigger(() => setAbout(true))} aria-label="About the scores" title="About the scores"><Info aria-hidden="true" size={20} /></button></div>
        </header>
        {page === 'rankings' && <RankingsView entries={entries} callbacks={editorial?.callbacks} onDetails={showReview} hash={baseHash} onNavigate={hash => navigate(hash, 'controls')} />}
        {page === 'recap' && <WeeklyRecap data={editorial} error={editorialError} onRetry={() => loadEditorial(true)} />}
        {postID && <section aria-label={commentID ? 'Saved reply from the archive' : 'Saved post from the archive'}>
          {archived === undefined ? <div className="thread-loading" role="status"><LoaderCircle aria-hidden="true" size={18} className="spin" />Opening the archive…</div> :
            archived && completedReview(archived.review) ? archived.parent ? <>
              <a className="archive-parent-link" href={'#post-' + archived.parent.id}>Parent post</a>
              <Comment item={archived.item} parent={archived.parent} entry={entries.get(reviewKey(archived.item, archived.parent))}
                onOpen={section => showReview(archived.item, archived.parent, undefined, section)} />
            </> : <PostCard key={postID} post={archived.item} entries={entries} archived
              bookmarkNote={networkArchive === null ? 'Saved review · checked ' + new Date(archived.review.fact_check!.checked_at).toLocaleDateString(undefined, {dateStyle: 'medium'}) : undefined}
              onRetry={loadArchive}
              saved={!!saved[postID]} onSave={() => bookmarks.toggle(archived.item)} onDetails={showReview} /> :
              archivedBookmark ? <PostCard key={postID} post={archivedBookmark.item} entries={entries} archived saved
                bookmarkNote="Saved text · Review unavailable." onRetry={loadArchive} onSave={() => bookmarks.toggle(archivedBookmark.item)} onDetails={showReview} /> :
              <div className="empty-feed"><h2>{commentID ? 'Archived reply unavailable' : 'Archived post unavailable'}</h2>
                <button className="text-button" onClick={loadArchive}>Retry</button> <a className="secondary-button" href={visitedPages.current.feed || '#home'}>Browse posts</a></div>}
        </section>}
        {(page === 'feed' || page === 'saved') && <>
        {(page === 'feed' || bookmarkCount > 0) && <div className="feed-toolbar">
        <div className="feed-browse"><div className="feed-tabs" role="tablist" aria-label="Post type">{postTypes.map(([type, label]) =>
          <button key={type} id={`feed-tab-${type}`} role="tab" aria-selected={tab === type} aria-controls="feed-results" tabIndex={tab === type ? 0 : -1}
            className={tab === type ? 'active' : ''} onClick={() => setView({media: type === 'media'})} onKeyDown={event => {
              if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
              event.preventDefault();
              const next = event.key === 'Home' ? 'all' : event.key === 'End' ? 'media' : type === 'all' ? 'media' : 'all';
              setView({media: next === 'media'});
              document.getElementById(`feed-tab-${next}`)?.focus();
            }}>{label}</button>)}</div>
        <div className="feed-search"><Search aria-hidden="true" size={17} /><input ref={searchRef} type="search" name="q" maxLength={300} autoComplete="off" aria-label={page === 'saved' ? 'Search bookmarks' : 'Search reviewed archive'} aria-keyshortcuts="/" placeholder={page === 'saved' ? 'Search bookmarks' : 'Search archive'} value={query} onChange={event => setView({query: event.target.value})} />{query && <button className="icon-button" aria-label="Clear search" onClick={() => { setView({query: ''}); searchRef.current?.focus(); }}><X aria-hidden="true" size={15} /></button>}</div></div>
        {page === 'feed' && <div className="feed-filters" role="group" aria-label="Feed filters">{feedFilters.map(([value, label]) =>
          <button key={value} aria-label={label} aria-pressed={filter === value} onClick={() => setView({filter: value})}
            aria-description={value === 'claims' ? 'Browse scored posts with checkable claims. Search also includes completed claim reviews without a harm score.' : undefined}>
            {value === 'claims' ? 'Claims' : label}
          </button>)}</div>}
        </div>}
        <div id="feed-results" role={page === 'feed' || bookmarkCount ? 'tabpanel' : undefined} aria-labelledby={page === 'feed' || bookmarkCount ? `feed-tab-${tab}` : undefined}>
        {page === 'feed' && stale && !error && <div className="partial-notice" role="status"><Info aria-hidden="true" size={15} />Showing recently saved posts while Truth Social is unavailable.</div>}
        {loadingFeed && !shown.length && <><Skeleton /><Skeleton /><Skeleton /></>}
        {bookmarks.storage === 'failed' && bookmarkCount > 0 && <p className="partial-notice" role="alert">This browser couldn’t store your latest bookmarks.</p>}
        {page === 'saved' && bookmarks.storage === 'limited' && <p className="partial-notice" role="status">Device storage is full. Some bookmarks have only their original text saved.</p>}
        {feedError && <div className="feed-error" role="alert"><Info aria-hidden="true" size={24} /><h2>The feed could not be loaded</h2><button className="secondary-button" onClick={() => { void load(true); void archiveFeed.load(); }}><RefreshCw aria-hidden="true" size={15} />Try again</button>{bookmarkCount > 0 && <a className="text-button" href="#saved">Open bookmarks</a>}</div>}
        {page === 'feed' && archiveFeed.failed && !feedError && <div className="partial-notice" role="status"><Info aria-hidden="true" size={15} />Archive unavailable.<button className="text-button" onClick={() => archiveFeed.load()}>Retry</button></div>}
        {(guessMode ? shown.filter(post => playable.has(post.id)) : shown).map(renderPost)}
        {guessMode && shown.length > playable.size && <details className="other-rounds">
          <summary>Reviews without a guessing round <span>{shown.length - playable.size}</span></summary>
          {shown.filter(post => !playable.has(post.id)).map(renderPost)}
        </details>}
        {!loadingFeed && !feedError && !(page === 'feed' && archiveFeed.failed) && !shown.length && <div className="empty-feed">
          <h2>{emptyTitle}</h2>
          {refining && (page === 'feed' || bookmarkCount > 0) ? <button className="secondary-button" onClick={() => setView({query: '', media: false})}>Clear filters</button> :
            page === 'saved' ? <a className="secondary-button" href={visitedPages.current.feed || '#home'}>Browse posts</a> :
            filter !== 'reviewed' ? <button className="secondary-button" onClick={() => setView({filter: 'reviewed'})}>Show reviewed posts</button> : null}
        </div>}
        {nextPage && page === 'feed' && <button className="load-more" disabled={loadingFeed} onClick={() => cachedPage?.next_cursor ? archiveFeed.load(cachedPage.next_cursor) : load()}>{loadingFeed ? <LoaderCircle aria-hidden="true" size={18} className="spin" /> : <ArrowDown aria-hidden="true" size={17} />}Load more posts</button>}
        </div>
        </>}
      </main>
    </div>
    <nav className="bottom-nav" aria-label="Mobile navigation"><PageLinks page={page} visits={visitedPages.current} bookmarks={bookmarkCount} mobile /></nav>
    {details && completedReview(detailsEntry?.result) && <ReviewDialog key={`${reviewKey(details.item, details.parent)}:${details.rankingContext?.category || 'reader'}`} {...details} entry={detailsEntry}
      callback={details.parent || details.rankingContext?.category === 'commenters' ? undefined : editorial?.callbacks[details.item.id]}
      onClose={closeReview} />}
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
      <i aria-hidden="true" style={{backgroundColor: severityInk(level)}} /><strong>{label}</strong><span>{range}</span>
    </li>)}</ul>
    <details className="about-section"><summary>How the score is calculated</summary>
      <p>The score combines harm in the wording or images with the risk of misleading claims. Cited disputes start at 20 points and mixed claims at 10. Public stakes, matching passages and related harm can raise those points. Minor errors are capped at five. Each additional distinct claim carries half the previous weight.</p>
      <p>Presidential authority adds a separate 50% adjustment for potential reach. Actual exposure is unknown. The total is capped at 100.</p>
    </details>
    <details className="about-section"><summary>Evidence and comment selection</summary>
      <p>Reviews check who made each claim, including quotations in memes, and compare it with available sources. The findings explain what those sources establish and where evidence is still missing. Claims about intent or coordination require evidence.</p>
      <p>Opening a thread checks its first 100 available replies, skips routine acknowledgments and shows reviewed comments with identified harm. Highlighted passages link to their findings.</p>
    </details>
    <details className="about-section"><summary>Christian teaching</summary>
      <p>The comparison links the reviewed words or images to selected biblical teachings on mercy, humility, dignity, service and truth. Verses may come from the Hebrew Bible or the New Testament. A post can express both agreement and tension. Factual comparisons require a consequential claim and sources showing what it gets wrong or leaves out.</p>
      <p>“White Jesus says” gives a satirical judgment on the wording. The linked verses use the World English Bible Classic.</p>
    </details>
    <details className="about-section"><summary>Saved reviews</summary>
      <p>A bookmark keeps the post and its last completed review on this device. Regrading an individual review recalculates its score from saved evidence and keeps the source-check date. “Recheck sources” requests a fresh check.</p>
    </details>
    <p className="about-source">TruthSorta is independent of Truth Social. No account is required. <a href="https://truthsocial.com/@realDonaldTrump" target="_blank" rel="noreferrer">Trump’s profile<ArrowUpRight aria-hidden="true" size={14} /></a></p>
  </dialog>;
}
