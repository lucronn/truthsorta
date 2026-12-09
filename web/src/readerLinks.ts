import type { ReviewSection } from './Assessment';
import type { ArchiveFilter } from './types';

export type ReaderPage = 'feed' | 'saved' | 'rankings' | 'recap' | 'archive';
export type FeedView = { filter: ArchiveFilter; query: string; media: boolean; game: boolean };

export function reviewHash(postID: string, commentID?: string, section: ReviewSection = 'overview') {
  const comment = commentID ? `/comment-${encodeURIComponent(commentID)}` : '';
  return `#post-${encodeURIComponent(postID)}${comment}?review=${section}`;
}

export function reviewUrl(postID: string, commentID?: string) {
  const url = new URL(window.location.pathname, window.location.origin);
  url.hash = reviewHash(postID, commentID);
  return url.href;
}

export function readerRoute(hash: string) {
  const [path, search] = hash.split('?');
  const params = new URLSearchParams(search);
  const archive = /^#post-([0-9]{1,64})(?:\/comment-([0-9]{1,64}))?$/.exec(path);
  const page: ReaderPage = archive ? 'archive' : path === '#saved' ? 'saved' :
    path === '#hall-of-claims' || path === '#top20' ? 'rankings' : path === '#weekly-recap' ? 'recap' : 'feed';
  const target = params.get('review');
  const section: ReviewSection | undefined = archive && target ?
    target === 'harm' || target === 'facts' ? target : 'overview' : undefined;
  const filter = params.get('filter');
  const view: FeedView = {
    filter: filter === 'reviewed' || filter === 'high_harm' ? filter : 'claims',
    query: (params.get('q') ?? '').slice(0, 300), media: params.get('type') === 'media', game: page === 'feed' && params.get('game') === '1',
  };
  return {page, postID: archive?.[1], commentID: archive?.[2], section, view};
}

export function listHash(page: 'feed' | 'saved', view: FeedView) {
  const params = new URLSearchParams();
  if (page === 'feed' && view.filter !== 'claims') params.set('filter', view.filter);
  if (view.query) params.set('q', view.query);
  if (view.media) params.set('type', 'media');
  if (page === 'feed' && view.game) params.set('game', '1');
  return (page === 'feed' ? '#home' : '#saved') + (params.size ? '?' + params.toString() : '');
}
