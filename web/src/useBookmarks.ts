import { useEffect, useRef, useState } from 'react';
import { APIError, fetchArchivedPost, reviewKey, reviews } from './api';
import { completedReview, impactVersion } from './reviewStatus';
import type { Post, Review, ReviewEntry } from './types';

interface Bookmark { item: Post; review?: Review; savedAt?: number }
type Bookmarks = Record<string, Bookmark>;
type Check = 'checking' | 'current' | 'missing' | 'unavailable';
const key = 'truth-reader-bookmarks';

function readBookmarks(): Bookmarks {
  try {
    const saved: Bookmarks = {};
    for (const row of Object.values(JSON.parse(localStorage.getItem(key) || '{}'))) {
      if (!row || typeof row !== 'object') continue;
      // Earlier versions stored the original post directly under its ID.
      const item = ('item' in row ? row.item : row) as Post;
      if (!item?.id || !item.account || typeof item.content_text !== 'string' || !Array.isArray(item.media_attachments)) continue;
      const review = 'review' in row ? row.review as Review : undefined;
      const savedAt = 'savedAt' in row && typeof row.savedAt === 'number' ? row.savedAt : undefined;
      const oldMaximum = review?.harm?.score === 100 && impactVersion(review) < 6;
      saved[item.id] = {item, savedAt, review: !oldMaximum && completedReview(review) ? review : undefined};
    }
    return saved;
  } catch { return {}; }
}

function storeBookmarks(saved: Bookmarks): 'complete' | 'limited' | 'failed' {
  try {
    localStorage.setItem(key, JSON.stringify(saved));
    return 'complete';
  } catch {
    const rows = Object.values(saved);
    const originals = Object.fromEntries(rows.map(({item, savedAt}) => [item.id, {item, savedAt}]));
    try { localStorage.setItem(key, JSON.stringify(originals)); } catch { return 'failed'; }
    // All originals have been committed. Retain the largest prefix of recent snapshots that fits.
    const recent = rows.filter(row => row.review).sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0) || b.item.id.localeCompare(a.item.id));
    let fit = 0, upper = recent.length - 1;
    while (fit < upper) {
      const count = Math.ceil((fit + upper) / 2);
      const snapshots = Object.fromEntries(recent.slice(0, count).map(row => [row.item.id, row]));
      try { localStorage.setItem(key, JSON.stringify({...originals, ...snapshots})); fit = count; }
      catch { upper = count - 1; }
    }
    return 'limited';
  }
}

export function useBookmarks(visible: boolean, entries: Map<string, ReviewEntry>) {
  const [saved, setSaved] = useState<Bookmarks>(readBookmarks);
  const [checks, setChecks] = useState<Record<string, Check>>({});
  const [storage, setStorage] = useState<ReturnType<typeof storeBookmarks>>('complete');
  const pending = useRef(new Set<string>());
  const wasVisible = useRef(false);
  const previousSaved = useRef(saved);

  useEffect(() => {
    if (saved === previousSaved.current) return;
    previousSaved.current = saved;
    setStorage(storeBookmarks(saved));
  }, [saved]);

  async function check({item, review}: Bookmark) {
    if (pending.current.has(item.id)) return;
    pending.current.add(item.id);
    if (review && !completedReview(reviews.snapshot().get(reviewKey(item))?.result)) reviews.seed(item, undefined, review);
    setChecks(previous => ({...previous, [item.id]: 'checking'}));
    try {
      const current = await fetchArchivedPost(item.id);
      if (!completedReview(current.review)) {
        setChecks(previous => ({...previous, [item.id]: 'missing'}));
        return;
      }
      reviews.seed(current.item, undefined, current.review);
      const accepted = reviews.snapshot().get(reviewKey(current.item))?.result ?? current.review;
      setSaved(previous => previous[item.id] ? {
        ...previous, [item.id]: {...previous[item.id], item: current.item, review: accepted},
      } : previous);
      setChecks(previous => ({...previous, [item.id]: 'current'}));
    } catch (error) {
      const state = error instanceof APIError && error.status === 404 ? 'missing' : 'unavailable';
      setChecks(previous => ({...previous, [item.id]: state}));
    } finally { pending.current.delete(item.id); }
  }
  useEffect(() => {
    const entering = visible && !wasVisible.current;
    wasVisible.current = visible;
    if (visible) for (const row of Object.values(saved)) if (entering || !checks[row.item.id]) void check(row);
  }, [visible, saved, checks]);

  useEffect(() => {
    // A review opened from a bookmark can be refreshed with a new source check or score.
    setSaved(previous => {
      const updated: Bookmarks = {};
      for (const row of Object.values(previous)) {
        const review = entries.get(reviewKey(row.item))?.result;
        if (completedReview(review) && review !== row.review) updated[row.item.id] = {...row, review};
      }
      return Object.keys(updated).length ? {...previous, ...updated} : previous;
    });
  }, [entries]);

  function toggle(item: Post) {
    const review = entries.get(reviewKey(item))?.result;
    setSaved(previous => {
      const next = {...previous};
      if (next[item.id]) delete next[item.id];
      else next[item.id] = {item, savedAt: Date.now(), review: completedReview(review) ? review : undefined};
      return next;
    });
    setChecks(previous => {
      const next = {...previous};
      delete next[item.id];
      return next;
    });
  }
  return {saved, checks, toggle, check, storage};
}
