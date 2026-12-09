import { useSyncExternalStore } from 'react';
import { request } from './api';
import { ratingLevels, type CommunityLevel, type CommunityRatingSummary } from './types';

const browserKey = 'truthsorta-rating-browser';
const uuid4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function browserID(create = false): string | undefined {
  try {
    const saved = localStorage.getItem(browserKey);
    if (saved && uuid4.test(saved)) return saved;
    if (create) {
      const id = crypto.randomUUID();
      localStorage.setItem(browserKey, id);
      return id;
    }
  } catch { /* Reading counts also works in a browser with storage disabled. */ }
}

type RatingState = {
  summary?: CommunityRatingSummary;
  fetchedAt?: number;
  loading?: boolean;
  saving?: CommunityLevel;
  error?: 'read' | 'save' | 'storage';
};

const empty: RatingState = {};
const states = new Map<string, RatingState>();
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
const current = (id: string) => states.get(id) ?? empty;
export const useRating = (id: string) => useSyncExternalStore(subscribe, () => current(id));

function update(id: string, state: RatingState) {
  states.set(id, state);
  listeners.forEach(listener => listener());
}

const queue = new Set<string>();
let scheduled = false;

function validSummary(summary?: CommunityRatingSummary): summary is CommunityRatingSummary {
  return !!summary && ratingLevels.every(level => Number.isSafeInteger(summary.counts?.[level]) && summary.counts[level] >= 0)
    && summary.total === ratingLevels.reduce((total, level) => total + summary.counts[level], 0)
    && (summary.your_rating === null || ratingLevels.includes(summary.your_rating));
}

async function readBatch() {
  while (queue.size) {
    const ids = [...queue].slice(0, 50);
    ids.forEach(id => queue.delete(id));
    const batch = ids.filter(id => current(id).loading).map(id => ({id, before: current(id)}));
    if (!batch.length) continue;
    let items: Record<string, CommunityRatingSummary> | undefined;
    try {
      const body = {item_ids: batch.map(row => row.id), browser_id: browserID()};
      ({items} = await request<{items: Record<string, CommunityRatingSummary>}>('/community/ratings/lookup', body));
    } catch { /* Each waiting card offers its own retry. */ }
    for (const {id, before} of batch) {
      // A vote may have started while these older counts were in flight.
      if (current(id) !== before) continue;
      const summary = items?.[id];
      update(id, validSummary(summary) ? {summary, fetchedAt: Date.now()} : {...before, loading: false, error: 'read'});
    }
  }
  scheduled = false;
}

export function readRating(id: string) {
  const state = current(id);
  if (state.loading || state.saving || Date.now() - (state.fetchedAt ?? 0) < 30_000) return;
  update(id, {...state, loading: true, error: undefined});
  queue.add(id);
  if (!scheduled) {
    scheduled = true;
    setTimeout(() => void readBatch(), 20);
  }
}

export async function saveRating(id: string, level: CommunityLevel) {
  const before = current(id);
  if (before.saving || before.summary?.your_rating === level && !before.error) return;
  update(id, {...before, saving: level, loading: false, error: undefined});
  try {
    // Coordinate first votes in new tabs before either creates the device ID.
    const identity = navigator.locks ? await navigator.locks.request(browserKey, () => browserID(true)) : browserID(true);
    if (!identity) {
      update(id, {...before, loading: false, error: 'storage'});
      return;
    }
    const summary = await request<CommunityRatingSummary>(`/community/ratings/${encodeURIComponent(id)}`, {level, browser_id: identity});
    update(id, validSummary(summary) && summary.your_rating === level
      ? {summary, fetchedAt: Date.now()} : {...before, loading: false, error: 'save'});
  } catch {
    update(id, {...before, loading: false, error: 'save'});
  }
}
