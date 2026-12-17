import { showImageTranscripts } from './readerFeatures';
import type { Account, ArchiveFilter } from './types';

export type PassageKey = `text-${number}` | `transcript-${number}-${number}` | `image-${number}`;
export type ReviewTarget = 'overview' | 'judgement' | PassageKey;

export function isPassageKey(value: string | null): value is PassageKey {
  // Older links to hidden transcripts open the item's full review.
  if (!showImageTranscripts && value?.startsWith('transcript-')) return false;
  return !!value && /^(?:text-\d{1,9}|transcript-\d{1,5}-\d{1,9}|image-\d{1,5})$/.test(value);
}

export type ReaderPage = 'feed' | 'saved' | 'rankings' | 'recap' | 'archive' | 'commenter';
export type FeedView = { filter: ArchiveFilter; query: string; media: boolean };

export function accountHandle(account: Account) {
  return (account.acct || account.username || '').trim().replace(/^@|@truthsocial\.com$/gi, '');
}

export function commenterHash(account: Account) {
  const handle = accountHandle(account).toLowerCase();
  if (handle === 'realdonaldtrump') return;
  if (account.id && /^\d{1,64}$/.test(account.id)) return '#commenter/id:' + account.id;
  if (/^[\w.-]{1,64}$/.test(handle)) return '#commenter/acct:' + handle;
}

export function reviewHash(postID: string, commentID?: string, target: ReviewTarget = 'overview') {
  const comment = commentID ? `/comment-${encodeURIComponent(commentID)}` : '';
  const query = isPassageKey(target) ? `review=overview&passage=${target}` : `review=${target}`;
  return `#post-${encodeURIComponent(postID)}${comment}?${query}`;
}

export function reviewUrl(postID: string, commentID?: string, target: ReviewTarget = 'overview', focusClaim?: number) {
  const url = new URL(window.location.pathname, window.location.origin);
  url.hash = reviewHash(postID, commentID, target);
  if (focusClaim != null) url.hash += '&claim=' + (focusClaim + 1);
  return url.href;
}

export function readerRoute(hash: string) {
  const [path, search] = hash.split('?');
  const params = new URLSearchParams(search);
  const archive = /^#post-([0-9]{1,64})(?:\/comment-([0-9]{1,64}))?$/.exec(path);
  const authorKey = /^#commenter\/(id:\d{1,64}|acct:[\w.-]{1,64})$/.exec(path)?.[1];
  const page: ReaderPage = authorKey ? 'commenter' : archive ? 'archive' : path === '#saved' ? 'saved' :
    path === '#hall-of-claims' || path === '#top20' ? 'rankings' : path === '#weekly-recap' ? 'recap' : 'feed';
  // Older shared links used review=harm or review=facts for the same item.
  const review = !!(archive && params.get('review'));
  const passage = params.get('passage');
  const claim = params.get('claim');
  const focusClaim = review && claim && /^\d{1,6}$/.test(claim) && Number(claim) > 0 ? Number(claim) - 1 : undefined;
  const filter = params.get('filter');
  const view: FeedView = {
    filter: filter === 'reviewed' || filter === 'high_harm' ? filter : 'claims',
    query: (params.get('q') ?? '').slice(0, 300), media: params.get('type') === 'media',
  };
  const focusJudgement = params.get('review') === 'judgement';
  return {page, authorKey, postID: archive?.[1], commentID: archive?.[2], review, focusClaim, focusJudgement,
    passage: review && isPassageKey(passage) ? passage : undefined, view};
}

export function listHash(page: 'feed' | 'saved', view: FeedView) {
  const params = new URLSearchParams();
  if (page === 'feed' && view.filter !== 'claims') params.set('filter', view.filter);
  if (view.query) params.set('q', view.query);
  if (view.media) params.set('type', 'media');
  return (page === 'feed' ? '#home' : '#saved') + (params.size ? '?' + params.toString() : '');
}
