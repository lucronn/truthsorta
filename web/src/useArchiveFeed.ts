import { useEffect, useRef, useState } from 'react';
import { fetchArchivedFeed, reviews } from './api';
import { materialClaimIndices } from './claimResearch';
import { completedReview, displayHarm, reviewReading } from './reviewStatus';
import type { FeedView } from './readerLinks';
import type { ArchivedFeed, FactReview, Post, ReviewEntry } from './types';

export function hasMaterialClaim(fact: FactReview) {
  return materialClaimIndices(fact).some(index => {
    const claim = fact.claims[index];
    return claim.claim.trim() && claim.verdict !== 'opinion' && claim.verdict !== 'satire';
  });
}

function searchWords(value: string) {
  return value.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu)?.join(' ') || '';
}

export function matchesRecentPost(post: Post, entry: ReviewEntry | undefined, {filter, query, media}: FeedView) {
  const review = entry?.result;
  if (!completedReview(review) || (media && !post.media_attachments.length)) return false;
  if (query.trim()) {
    const words = searchWords(query);
    const texts = [post.content_text, ...(review.fact_check.screenshot_transcripts || []).map(row => row.text)];
    if (!words || !texts.some(text => searchWords(text).includes(words))) return false;
  }
  if (filter === 'reviewed') return true;
  if (filter === 'claims') {
    if (!hasMaterialClaim(review.fact_check)) return false;
    const hasClaim = review.has_post_claim ?? (
      !!post.content_text.replace(/https?:\/\/\S+/gi, '').trim() && review.fact_check.fact_check_status !== 'no_verifiable_claim'
    );
    return hasClaim && (!!query.trim() || !!displayHarm(review, reviewReading(post, review)));
  }
  const level = displayHarm(review, reviewReading(post, review))?.level;
  return level === 'high' || level === 'critical';
}

type Page = ArchivedFeed & {pages: number};
export function useArchiveFeed(active: boolean, {filter, query, media}: FeedView) {
  const key = JSON.stringify([filter, query.trim(), media]);
  const [feeds, setFeeds] = useState<Record<string, Page>>({});
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [errors, setErrors] = useState<Record<string, 'initial' | 'page' | undefined>>({});
  const pending = useRef(new Set<string>());
  const result = feeds[key];

  async function load(before?: string) {
    if (pending.current.has(key)) return;
    pending.current.add(key);
    setBusy(previous => ({...previous, [key]: true}));
    setErrors(previous => ({...previous, [key]: undefined}));
    try {
      const response = await fetchArchivedFeed(filter, query, media, before);
      for (const {item, review} of response.items) reviews.seed(item, undefined, review);
      setFeeds(previous => {
        const items = new Map((before ? previous[key]?.items || [] : []).map(row => [row.item.id, row]));
        response.items.forEach(row => items.set(row.item.id, row));
        return {...previous, [key]: {...response, items: [...items.values()], pages: before ? (previous[key]?.pages || 1) + 1 : 1}};
      });
    } catch { setErrors(previous => ({...previous, [key]: before ? 'page' : 'initial'})); }
    finally {
      pending.current.delete(key);
      setBusy(previous => ({...previous, [key]: false}));
    }
  }
  useEffect(() => {
    if (!active || result || errors[key]) return;
    if (!query.trim()) { void load(); return; }
    const timer = setTimeout(() => { void load(); }, 220);
    return () => clearTimeout(timer);
  }, [active, key]);

  useEffect(() => {
    if (!active || !result || errors[key]) return;
    const depth = history.state?.readerFeed;
    if (depth?.key === key && depth.pages > result.pages && result.next_cursor) {
      void load(result.next_cursor);
    } else {
      history.replaceState({...history.state, readerFeed: {key, pages: result.pages}}, '');
    }
  }, [active, key, result, errors]);

  return {result, loading: !!busy[key] || (!result && !errors[key]), failed: !!errors[key], failedPage: errors[key] === 'page', load};
}
