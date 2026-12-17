import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ArrowDown, ArrowLeft, ArrowUpRight, Bookmark, CalendarDays, ChevronDown, Home, Info, LoaderCircle, MessageCircle, RefreshCw, Search, ShieldCheck, Trophy, X } from 'lucide-react';
import { ReviewDialog } from './Assessment';
import { fetchArchivedComment, fetchArchivedPost, fetchEditorial, fetchFeed, fetchThread, reviewKey, reviews } from './api';
import { dismissOnBackdrop, modalTrigger, useModal } from './useModal';
import { RankingsView } from './Rankings';
import { CommenterPage } from './CommenterPage';
import { WeeklyRecap } from './Editorial';
import { Comment, ReviewCard } from './ReviewCard';
import { reviewedCommentHarm, routineReply } from './commentFilter';
import { completedReview } from './reviewStatus';
import { severityInk } from './severity';
import { isPassageKey, listHash, readerRoute, reviewHash, type FeedView, type PassageKey, type ReaderPage, type ReviewTarget } from './readerLinks';
import { useReaderHistory } from './useReaderHistory';
import { useBookmarks } from './useBookmarks';
import { FeedTabs } from './FeedTabs';
import { hasMaterialClaim, matchesRecentPost, useArchiveFeed } from './useArchiveFeed';
import type { ArchivedPost, EditorialSnapshot, Post, RankingContext, Rankings, ReviewEntry, Thread } from './types';

type OpenReview = (item: Post, parent?: Post, ranking?: RankingContext, target?: ReviewTarget) => void;
type OpenThreads = Map<string, {thread: Thread; visible: number}>;

function count(n?: number) { return n == null ? '—' : Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 }).format(n); }
function PostCard({ post, entries, saved, onSave, onDetails, openThreads, archived = false, bookmarkNote, onRetry }: {
  post: Post; entries: Map<string, ReviewEntry>; saved: boolean; onSave: () => void;
  onDetails: OpenReview; openThreads: OpenThreads; archived?: boolean; bookmarkNote?: string; onRetry?: () => void;
}) {
  const key = reviewKey(post);
  const restored = openThreads.get(key);
  const [open, setOpen] = useState(!!restored);
  const [thread, setThread] = useState<Thread | null>(restored?.thread ?? null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [visible, setVisible] = useState(restored?.visible ?? 10);
  const threadPending = useRef(false);
  const threadToggle = useRef<HTMLButtonElement>(null);
  const threadID = useId();
  const entry = entries.get(key);
  // Back from a profile must restore the exact reply, including later pages.
  useEffect(() => {
    if (open && thread) openThreads.set(key, {thread, visible});
    else openThreads.delete(key);
  }, [key, open, thread, visible, openThreads]);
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
  const progress = replies.length ? `${reviewed} of ${replies.length} eligible replies reviewed` : 'No eligible replies.';
  const note = bookmarkNote && <p className="bookmark-note" role="status">
    {bookmarkNote}{onRetry && <button className="text-button" onClick={onRetry}>Retry</button>}
  </p>;
  return <article className="post-card" data-testid="post-card" id={`post-${post.id}`} tabIndex={-1}>
    <div className="post-body capture-card ranked-comment-card">
      <ReviewCard item={post} kind="post" entry={entry} permalink={archived ? undefined : `#post-${post.id}`}
        note={note} onOpen={target => onDetails(post, undefined, undefined, target)}>
        <div className="post-actions">
          <button ref={threadToggle} className={open ? 'active-action' : ''} onClick={() => open ? setOpen(false) : loadThread()} aria-expanded={open} aria-controls={open ? threadID : undefined} aria-label={open ? 'Hide comments' : 'Show first 100 comments'}
            aria-description={post.replies_count == null ? undefined : `${post.replies_count.toLocaleString()} ${post.replies_count === 1 ? 'reply' : 'replies'} on Truth Social`}>
            <MessageCircle aria-hidden="true" size={15} /><span className="comment-count">{count(post.replies_count)}</span>
          </button>
          <button onClick={onSave} className={saved ? 'bookmark-action saved' : 'bookmark-action'} aria-pressed={saved} aria-label={saved ? 'Remove bookmark' : 'Bookmark post'}><Bookmark aria-hidden="true" size={16} fill={saved ? 'currentColor' : 'none'} /></button>
        </div>
      </ReviewCard>
    </div>
    {open && <section id={threadID} className="thread" aria-label="Comments" data-testid="thread">
      <div className="thread-heading"><div><h3>{complete || harmful.length ? <>Flagged replies <span>{harmful.length}</span></> : 'Replies'}</h3>
        {thread && <p role="status" className={complete ? 'visually-hidden' : undefined}>
          {complete ? 'Reply reviews complete.' : progress}{unavailable > 0 && ` · ${unavailable} unavailable`}
        </p>}
      </div><button className="icon-button" onClick={() => {
        setOpen(false);
        threadToggle.current?.focus();
      }} aria-label="Collapse comments"><ChevronDown aria-hidden="true" size={19} className="rotate" /></button></div>
      {loading && <div className="thread-loading" role="status"><LoaderCircle aria-hidden="true" size={18} className="spin" />Loading comments…</div>}
      {error && <div className="thread-error" role="alert">Comments couldn’t be loaded.<button className="text-button" onClick={loadThread}>Try again</button></div>}
      {thread && <>
        <details className="thread-coverage">
          <summary>First 100 replies · Highest harm first</summary>
          {complete && <p>{progress}</p>}
          {post.replies_count != null && <p>{post.replies_count.toLocaleString()} {post.replies_count === 1 ? 'reply' : 'replies'} on Truth Social</p>}
          <p>{thread.comments_fetched} retrieved · {thread.comments_skipped} routine replies skipped · {hidden} without identified harm</p>
        </details>
        {!thread.comments_coverage.complete && thread.comments_coverage.stop_reason !== 'comment_limit' && <div className="partial-notice"><Info aria-hidden="true" size={15} />Only part of this thread is available.</div>}
        {harmful.slice(0, visible).map(({comment, review}) => <Comment key={comment.id} item={comment} parent={post} entry={review} threaded onOpen={section => onDetails(comment, post, undefined, section)} />)}
        {visible < harmful.length && <button className="more-comments" onClick={() => setVisible(v => Math.min(v + 20, 100))}>Show {Math.min(20, harmful.length - visible)} more comments<ChevronDown aria-hidden="true" size={16} /></button>}
      </>}
    </section>}
  </article>;
}
function Skeleton() { return <div className="post-skeleton" aria-label="Loading posts"><div><i /><span /></div><b /><b /><b className="short" /><section /></div>; }
const scale = [
  ['none', 'Minimal', '0–9'], ['low', 'Low', '10–24'], ['medium', 'Moderate', '25–44'],
  ['high', 'High', '45–69'], ['critical', 'Critical', '70–100'],
] as const;
const wordmark = <span className="brand-wordmark">Truth<span>Sorta</span><sup aria-hidden="true">*</sup></span>;
const homeTitle = 'TruthSorta — Trump’s posts, annotated';
const pageNames = {feed: 'Trump’s posts', archive: 'Archived post', saved: 'Bookmarks', rankings: 'Hall of Claims', recap: 'Weekly recap', commenter: 'Commenter profile'};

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

type ReviewDetail = {item: Post; parent?: Post; rankingContext?: RankingContext; passage?: PassageKey; focusClaim?: number};
type ArchiveItem = ArchivedPost & {parent?: Post};

export default function App() {
  const mainRef = useRef<HTMLElement>(null);
  const {visit, navigate} = useReaderHistory(mainRef);
  const route = readerRoute(visit.hash);
  const openedReviews = useRef(new Map<string, ReviewDetail>());
  const openThreads = useRef<OpenThreads>(new Map());
  const opened = visit.background ? openedReviews.current.get(visit.background + visit.hash) : undefined;
  const baseHash = opened ? visit.background! : visit.hash;
  const {page, view, postID, commentID, authorKey} = readerRoute(baseHash);
  const visitedPages = useRef<Partial<Record<ReaderPage, string>>>(history.state?.readerVisits || {});
  if (page !== 'archive' && page !== 'commenter') visitedPages.current[page] = baseHash;
  useEffect(() => { history.replaceState({...history.state, readerVisits: visitedPages.current}, ''); }, [baseHash]);
  const {filter, query, media} = view;
  const tab = media ? 'media' : 'all';
  function setView(update: Partial<FeedView>) {
    if (page === 'feed' || page === 'saved') navigate(listHash(page, {...view, ...update}), 'controls');
  }
  const [posts, setPosts] = useState<Post[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(page === 'feed');
  const [error, setError] = useState(false);
  const [stale, setStale] = useState(false);
  const [editorial, setEditorial] = useState<EditorialSnapshot | null>(null);
  const [rankings, setRankings] = useState<Rankings | null>(null);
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
  const needsEditorial = page === 'rankings' || page === 'recap' || (route.review && !route.passage && !route.commentID);
  useEffect(() => { if (needsEditorial) void loadEditorial(); }, [needsEditorial]);
  const archiveKey = postID ? [postID, commentID].filter(Boolean).join('/') : '';
  async function loadArchive() {
    if (!postID || archiveRequests.current.has(archiveKey)) return;
    archiveRequests.current.add(archiveKey);
    if (archives[archiveKey] === null) {
      setArchives(previous => {
        const next = {...previous};
        delete next[archiveKey];
        return next;
      });
    }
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
  function showReview(item: Post, parent?: Post, rankingContext?: RankingContext, target: ReviewTarget = 'overview', within = false) {
    // A legacy Hall row without its parent can still be read in the originating list.
    const hash = rankingContext?.category === 'commenters' && !parent
      ? baseHash + (baseHash.includes('?') ? '&' : '?') + 'reply=' + encodeURIComponent(item.id)
        + (isPassageKey(target) ? '&passage=' + target : target === 'judgement' ? '&review=judgement' : '')
      : reviewHash(parent?.id || item.id, parent ? item.id : undefined, target);
    openedReviews.current.set((baseHash || '#home') + hash, {item, parent, rankingContext,
      passage: isPassageKey(target) ? target : undefined});
    navigate(hash, within ? 'section' : 'review');
  }
  function closeReview() {
    if (history.state?.readerBackground) history.back();
    else navigate(visit.hash.split('?')[0], 'controls');
  }

  const networkArchive = archives[archiveKey];
  const archived: ArchiveItem | null | undefined = networkArchive || (archivedBookmark?.review ?
    {item: archivedBookmark.item, review: archivedBookmark.review} : networkArchive);
  const details: ReviewDetail | undefined = opened || (route.review && archived ? {...archived, passage: route.passage, focusClaim: route.focusClaim} : undefined);
  const detailsEntry = details ? entries.get(reviewKey(details.item, details.parent)) : undefined;
  const pageName = commentID ? 'Archived reply' : pageNames[page];
  const title = details && completedReview(detailsEntry?.result)
    ? 'Review & sources · ' + (details.item.account.display_name || details.item.account.acct || pageName) + ' — TruthSorta'
    : page === 'feed' ? homeTitle : pageName + ' — TruthSorta';
  useEffect(() => { document.title = title; }, [title]);
  useLayoutEffect(() => {
    if (visit.move === 'controls' && page === 'archive') {
      const id = commentID ? 'comment-' + commentID : 'post-' + postID;
      (document.getElementById(id) ?? mainRef.current)?.focus({preventScroll: true});
    }
  }, [visit, page, commentID, postID]);
  const refining = !!query.trim() || media;
  const bookmarkCount = Object.keys(saved).length;
  useEffect(() => {
    if (page === 'saved' && !bookmarkCount && refining) setView({query: '', media: false});
  }, [page, bookmarkCount, refining]);
  const cachedPage = archiveFeed.result;
  const loadedPosts = new Map<string, Post>();
  if (page === 'feed') {
    for (const row of cachedPage?.items || []) {
      const review = entries.get(reviewKey(row.item))?.result;
      if (!completedReview(review)) continue;
      if (filter === 'claims' && review.fact_check.context_claim_indices?.length && !hasMaterialClaim(review.fact_check)) continue;
      loadedPosts.set(row.item.id, row.item);
    }
    for (const item of posts) {
      if (!loadedPosts.has(item.id) && matchesRecentPost(item, entries.get(reviewKey(item)), view)) loadedPosts.set(item.id, item);
    }
  }
  const shown = page === 'saved' ? Object.values(saved).map(row => row.item).filter(post =>
    (!media || post.media_attachments.length > 0) && post.content_text.toLowerCase().includes(query.trim().toLowerCase())) :
    [...loadedPosts.values()].sort((a, b) => b.id.length - a.id.length || b.id.localeCompare(a.id));
  const moreRecent = !!cursor && !!cachedPage && !cachedPage.items.length && !refining;
  const nextPage = cachedPage?.next_cursor || moreRecent;
  const loadingFeed = page === 'feed' && (archiveFeed.loading || loading && !refining && !cachedPage?.items.length);
  const feedError = page === 'feed' && error && (!refining || archiveFeed.failed) && !cachedPage?.items.length && !shown.length;
  const done = posts.some(post => completedReview(entries.get(reviewKey(post))?.result));
  const emptyTitle = page === 'saved' ? bookmarkCount ? 'No matching bookmarks' : 'No bookmarks on this device' :
    refining ? 'No matching posts' : filter === 'high_harm' ? 'No high-harm posts in this view' :
    done && filter === 'claims' ? 'No scored posts with claims' : 'No completed reviews to show';
  const feedStatus = loadingFeed && !shown.length ? 'Loading posts…' :
    shown.length ? `${shown.length} reviewed ${shown.length === 1 ? 'post' : 'posts'}` : '';
  const beforePage = useRef<{hash: string; ids: Set<string>} | null>(null);
  function loadOlderPosts() {
    beforePage.current = {hash: baseHash, ids: new Set(loadedPosts.keys())};
    if (cachedPage?.next_cursor) void archiveFeed.load(cachedPage.next_cursor);
    else void load();
  }
  useLayoutEffect(() => {
    const previous = beforePage.current;
    if (!previous) return;
    if (loadingFeed && previous.hash === baseHash) return;
    beforePage.current = null;
    if (previous.hash !== baseHash || details || document.activeElement !== document.body) return;
    const first = shown.find(post => !previous.ids.has(post.id));
    if (first) document.getElementById('post-' + first.id)?.focus({preventScroll: true});
  }, [baseHash, loadingFeed, shown, details]);
  function renderPost(post: Post) {
    const bookmark = page === 'saved' ? saved[post.id] : undefined;
    const check = bookmarks.checks[post.id];
    let note: string | undefined;
    if (bookmark && (check === 'unavailable' || check === 'missing')) {
      const date = bookmark.review?.fact_check?.checked_at;
      note = date ? 'Saved review · checked ' + new Date(date).toLocaleDateString(undefined, {dateStyle: 'medium'}) :
        check === 'missing' ? 'No completed review available.' : 'Saved text · Review unavailable.';
    }
    return <PostCard key={post.id} post={post} entries={entries} openThreads={openThreads.current} saved={!!saved[post.id]} onSave={() => bookmarks.toggle(post)}
      onDetails={showReview}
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
      </nav></div></aside>
      <main ref={mainRef} id="main-content" className="feed-column" tabIndex={-1}>
        <header className="feed-header">
          <div className="feed-page">
            {page === 'commenter' && history.state?.readerCanGoBack
              ? <button className="icon-button" aria-label="Back" onClick={() => history.back()}><ArrowLeft aria-hidden="true" size={20} /></button>
              : page !== 'feed' && <img className="mobile-logo" src="/brand/truthsorta-mark.svg" alt="TruthSorta" />}
            <div className="feed-page-title">
              <h1>{page === 'feed' ? <><span className="home-page-name">{pageNames.feed}</span>{wordmark}</> : pageName}</h1>
              {page === 'feed' && <p className="reader-intro">AI fact checks and harm scores</p>}
              {page === 'saved' && bookmarkCount > 0 && <p className="feed-status" role="status" aria-label="Bookmark count">
                {refining ? `${shown.length} of ${bookmarkCount}` : bookmarkCount} on this device
              </p>}
            </div>
          </div>
          <div className="feed-header-actions">{page === 'feed' &&
            <button className="icon-button" onClick={() => { void load(true); void loadEditorial(true); void archiveFeed.load(); }} disabled={loadingFeed} aria-label="Refresh feed" title="Refresh feed"><RefreshCw aria-hidden="true" size={18} className={loadingFeed ? 'spin' : ''} /></button>
          }<button className="icon-button mobile-about" aria-haspopup="dialog" onClick={modalTrigger(() => setAbout(true))} aria-label="About the scores" title="About the scores"><Info aria-hidden="true" size={20} /></button></div>
        </header>
        {(page === 'feed' || page === 'saved' || page === 'archive') && bookmarks.storage === 'failed' &&
          <p className="partial-notice" role="alert">This browser couldn’t save your bookmark changes. They may be lost when you reload.</p>}
        {page === 'feed' && <div className="visually-hidden" role="status">{feedStatus}</div>}
        {page === 'rankings' && <RankingsView data={rankings} onData={setRankings} entries={entries} callbacks={editorial?.callbacks}
          onDetails={showReview} hash={baseHash} onNavigate={hash => navigate(hash, 'controls')} />}
        {authorKey && <CommenterPage key={authorKey} authorKey={authorKey} entries={entries}
          onOpen={(item, parent, section) => showReview(item, parent, undefined, section)} />}
        {page === 'recap' && <WeeklyRecap data={editorial} error={editorialError} onRetry={() => loadEditorial(true)}
          hash={baseHash} onNavigate={hash => navigate(hash, 'controls')} />}
        {postID && <section aria-label={commentID ? 'Saved reply from the archive' : 'Saved post from the archive'}>
          {archived === undefined ? <div className="thread-loading" role="status"><LoaderCircle aria-hidden="true" size={18} className="spin" />Opening the archive…</div> :
            archived && completedReview(archived.review) ? archived.parent ? <>
              <a className="archive-parent-link" href={'#post-' + archived.parent.id}>Parent post</a>
              <Comment item={archived.item} parent={archived.parent} entry={entries.get(reviewKey(archived.item, archived.parent))}
                onOpen={section => showReview(archived.item, archived.parent, undefined, section)} />
            </> : <PostCard key={postID} post={archived.item} entries={entries} openThreads={openThreads.current} archived
              bookmarkNote={networkArchive === null ? 'Saved review · checked ' + new Date(archived.review.fact_check!.checked_at).toLocaleDateString(undefined, {dateStyle: 'medium'}) : undefined}
              onRetry={loadArchive}
              saved={!!saved[postID]} onSave={() => bookmarks.toggle(archived.item)} onDetails={showReview} /> :
              archivedBookmark ? <PostCard key={postID} post={archivedBookmark.item} entries={entries} openThreads={openThreads.current} archived saved
                bookmarkNote="Saved text · Review unavailable." onRetry={loadArchive} onSave={() => bookmarks.toggle(archivedBookmark.item)} onDetails={showReview} /> :
              <div className="empty-feed"><h2 role="alert">{commentID ? 'Archived reply unavailable' : 'Archived post unavailable'}</h2>
                <button className="text-button" onClick={loadArchive}>Retry</button> <a className="secondary-button" href={visitedPages.current.feed || '#home'}>Browse posts</a></div>}
        </section>}
        {(page === 'feed' || page === 'saved') && <>
        {(page === 'feed' || bookmarkCount > 0) && <div className="feed-toolbar">
          <FeedTabs tab={tab} filter={page === 'feed' ? filter : undefined} onChange={setView} />
          <div className="feed-search">
            <Search aria-hidden="true" size={17} />
            <input ref={searchRef} type="search" name="q" maxLength={300} autoComplete="off"
              aria-label={page === 'saved' ? 'Search bookmarks' : 'Search reviewed archive'} aria-keyshortcuts="/"
              placeholder={page === 'saved' ? 'Search bookmarks' : 'Search archive'}
              value={query} onChange={event => setView({query: event.target.value})} />
            {query && <button className="icon-button" aria-label="Clear search"
              onClick={() => { setView({query: ''}); searchRef.current?.focus(); }}>
              <X aria-hidden="true" size={15} />
            </button>}
          </div>
        </div>}
        <div id="feed-results" role={page === 'feed' || bookmarkCount ? 'tabpanel' : undefined} aria-labelledby={page === 'feed' || bookmarkCount ? `feed-tab-${tab}` : undefined}>
        {page === 'feed' && stale && !error && <div className="partial-notice" role="status"><Info aria-hidden="true" size={15} />Showing recently saved posts while Truth Social is unavailable.</div>}
        {loadingFeed && !shown.length && <><Skeleton /><Skeleton /><Skeleton /></>}
        {page === 'saved' && bookmarks.storage === 'limited' && <p className="partial-notice" role="status">Device storage is full. Some bookmarks have only their original text saved.</p>}
        {feedError && <div className="feed-error" role="alert"><Info aria-hidden="true" size={24} /><h2>The feed could not be loaded</h2><button className="secondary-button" onClick={() => { void load(true); void archiveFeed.load(); }}><RefreshCw aria-hidden="true" size={15} />Try again</button>{bookmarkCount > 0 && <a className="text-button" href="#saved">Open bookmarks</a>}</div>}
        {page === 'feed' && archiveFeed.failed && !archiveFeed.failedPage && !feedError && <div className="partial-notice" role="status"><Info aria-hidden="true" size={15} />Archive unavailable.<button className="text-button" onClick={() => archiveFeed.load()}>Retry</button></div>}
        {shown.map(renderPost)}
        {!loadingFeed && !feedError && !(page === 'feed' && archiveFeed.failed) && !shown.length && <div className="empty-feed">
          <h2 aria-live="polite">{emptyTitle}</h2>
          {page === 'saved' && !bookmarkCount ? <>
            <p>Use the bookmark icon <Bookmark aria-hidden="true" size={16} /> below a post to save it and its review here.</p>
            <a className="secondary-button" href={visitedPages.current.feed || '#home'}>Browse posts</a>
          </> :
            (refining || page === 'feed' && filter !== 'reviewed') && <button className="secondary-button" onClick={() => {
              setView({query: '', media: false, filter: page === 'feed' ? 'reviewed' : filter});
              document.getElementById('feed-tab-all')?.focus();
            }}>{page === 'saved' ? 'Show all bookmarks' : 'Show all reviewed posts'}</button>}
        </div>}
        {nextPage && page === 'feed' && (archiveFeed.failedPage ?
          <div className="thread-error" role="alert">Couldn’t load older posts.<button className="text-button" onClick={loadOlderPosts}>Retry</button></div> :
          <button className="load-more" disabled={loadingFeed} onClick={loadOlderPosts}>
            {loadingFeed ? <LoaderCircle aria-hidden="true" size={18} className="spin" /> : <ArrowDown aria-hidden="true" size={17} />}Load more posts
          </button>)}
        </div>
        </>}
      </main>
    </div>
    <nav className="bottom-nav" aria-label="Mobile navigation"><PageLinks page={page} visits={visitedPages.current} bookmarks={bookmarkCount} mobile /></nav>
    {details && completedReview(detailsEntry?.result) && <ReviewDialog key={`${reviewKey(details.item, details.parent)}:${details.rankingContext?.category || 'reader'}`} {...details} entry={detailsEntry}
      focusJudgement={route.focusJudgement}
      callback={details.parent || details.rankingContext?.category === 'commenters' ? undefined : editorial?.callbacks[details.item.id]}
      onTarget={target => showReview(details.item, details.parent, details.rankingContext, target, true)} onClose={closeReview} />}
    {about && <About onClose={() => setAbout(false)} />}
  </>;
}
function About({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useModal(ref);
  return <dialog className="about-dialog" ref={ref} aria-labelledby="about-title" onCancel={onClose} onClick={dismissOnBackdrop(onClose)}>
    <button className="icon-button about-close" onClick={onClose} aria-label="Close about"><X aria-hidden="true" size={21} /></button>
    <h2 id="about-title">About the scores</h2>
    <p>TruthSorta uses AI to review Donald Trump’s Truth Social posts and selected replies.</p>
    <h3>Harm · 0–100</h3>
    <p>Harm combines the impact of the words and images with the risk of misleading readers.</p>
    <ul className="about-scale">{scale.map(([level, label, range]) => <li key={level}>
      <i aria-hidden="true" style={{backgroundColor: severityInk(level)}} /><strong>{label}</strong><span>{range}</span>
    </li>)}</ul>
    <h3>Factuality risk · 0–60</h3>
    <p>Risk rises when sources contradict a claim, support only part of it or leave it unsupported.</p>
    <details className="about-section"><summary>Score calculation</summary>
      <p>The score combines harm in the text or images with factuality risk. Cited disputes start at 20 points and mixed claims at 10. Unsupported factual claims carry 5–30 points. They start at 5, or 10 after an inconclusive source check.</p>
      <p>TruthSorta labels a president’s own factual assertion “Lie” when a completed source check finds no support. The claim starts at 20 points. Establishing what the speaker knew or intended requires separate evidence.</p>
      <p>Public stakes, matching passages and related harm can raise the score. Minor errors have a five-point cap. Each additional distinct claim carries half the previous weight.</p>
      <p>Presidential reach adds 50% to the initial calculation. Additional points count less as the score rises.</p>
      <p>Scores of 80–99 reflect targeted hate or violence. Specific targets, mobilization and threatening imagery raise the score. A 100 requires a call for physical violence and a separate visual that reinforces it.</p>
    </details>
    <details className="about-section"><summary>Sources and replies</summary>
      <p>Reviews identify who made a claim, including quotations in memes, and what sources can verify. Findings about intent or coordination require evidence. Select a highlighted passage for its findings.</p>
      <p>Each opened thread samples the first 100 available replies. It skips routine acknowledgments and shows replies with documented harm.</p>
    </details>
    <details className="about-section"><summary>Christian teaching</summary>
      <p>“The Bible says...” quotes the Hebrew Bible or the New Testament from the World English Bible Classic. TruthSorta adds its own satirical judgement of the post or reply.</p>
      <p>A post may support or conflict with teachings on mercy, humility, dignity, service and truth, or do both. Factual comparisons require a consequential claim and sources documenting an error or omission.</p>
    </details>
    <details className="about-section"><summary>Saved reviews</summary>
      <p>Bookmarks keep the post and its last completed review on this device. Regrading uses saved evidence and preserves the source-check date. “Recheck sources” requests a fresh check.</p>
    </details>
    <p className="about-source">Independent of Truth Social. No account required. <a href="https://truthsocial.com/@realDonaldTrump" target="_blank" rel="noreferrer">Trump’s profile<ArrowUpRight aria-hidden="true" size={14} /></a></p>
  </dialog>;
}
