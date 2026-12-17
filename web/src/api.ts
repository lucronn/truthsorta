import type { Feed, Post, Review, ReviewEntry, ReviewInput, Thread, Rankings, RankedCommenters, EditorialSnapshot, ArchivedPost, ArchivedFeed, ArchiveFilter, CommenterProfile } from './types';
import { routineReply } from './commentFilter';
import { cleanText, safeUrl } from './text';
import { completedReview, impactVersion } from './reviewStatus';

const defaultAPIBase = import.meta.env.DEV ? '/api' : '/';
const base = (import.meta.env.VITE_API_BASE_URL || defaultAPIBase).replace(/\/$/, '');

const reviewErrors: Record<string, string> = {
  cached_review_missing: 'No compatible saved evidence. No new analysis was performed.',
  review_content_changed: 'This item changed since its saved review. Choose Recheck sources to review the new content.',
  review_item_unknown: 'Reload the feed before reviewing this item.',
  review_item_mismatch: 'This item changed while loading. Reload the feed.',
  review_quota_exhausted: 'The review service has reached its allowance. The saved review is available if one exists.',
  review_rate_limited: 'The review service is temporarily rate limited.',
  review_openai_quota_exhausted: 'OpenAI has reached its review allowance. The queue will retry after it resets.',
  review_openai_rate_limited: 'OpenAI is rate limited. The queue will retry after the cooldown.',
  evidence_unavailable: 'Sources could not be retrieved. This claim has not been verified.',
};

export class APIError extends Error {
  constructor(public status: number, public code?: string) { super(code && reviewErrors[code] || `Request unavailable (${status}). Please try again.`); }
}

export { safeUrl };

export async function request<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(base + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { accept: 'application/json', ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body), credentials: 'omit',
    referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(60_000),
  });
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    throw new APIError(response.status, typeof data?.detail?.code === 'string' ? data.detail.code : undefined);
  }
  return response.json();
}

export const fetchFeed = (cursor?: string) => request<Feed>(`/feed?limit=10${cursor ? `&max_id=${encodeURIComponent(cursor)}` : ''}`);
export const fetchThread = (id: string) => request<Thread>(`/posts/${encodeURIComponent(id)}/review-candidates`);
export const fetchRankings = (refresh = false) => request<Rankings>(refresh ? '/rankings?refresh=true' : '/rankings');
export const fetchRankedCommenters = (cursor: string) =>
  request<RankedCommenters>('/rankings/commenters?cursor=' + encodeURIComponent(cursor));
export const fetchEditorial = () => request<EditorialSnapshot>('/editorial');
export function fetchArchivedFeed(filter: ArchiveFilter, query: string, media: boolean, cursor?: string) {
  const params = new URLSearchParams({filter});
  if (query.trim()) params.set('q', query.trim());
  else if (filter === 'claims') params.set('scored', 'true');
  if (media) params.set('media', 'true');
  if (cursor) params.set('max_id', cursor);
  return request<ArchivedFeed>(`/editorial/feed?${params}`);
}
export const fetchArchivedPost = (id: string) => request<ArchivedPost>(`/editorial/posts/${encodeURIComponent(id)}`);
export const fetchArchivedComment = (postID: string, commentID: string) =>
  request<ArchivedPost & {parent: Post}>(`/editorial/posts/${encodeURIComponent(postID)}/comments/${encodeURIComponent(commentID)}`);

export function fetchCommenterProfile(authorKey: string, cursor?: string) {
  const params = new URLSearchParams({limit: '20'});
  if (cursor) params.set('cursor', cursor);
  return request<CommenterProfile>(`/editorial/commenters/${encodeURIComponent(authorKey)}?${params}`);
}

export function reviewInput(item: Post, parent?: Post): ReviewInput {
  const context = cleanText(`${item.account.acct ? `Author: @${item.account.acct}. ` : ''}${item.created_at ? `Posted: ${item.created_at}. ` : ''}${parent ? `Parent post: ${parent.content_text}` : ''}`);
  return {
    item_id: item.id, post_id: parent?.id || item.id,
    text: cleanText(item.content_text),
    context: context.length > 4000 ? context.slice(0, 3940) + ' [Parent context truncated to fit the review limit.]' : context,
    image_urls: [...new Set((item.media_attachments || []).filter(m => m.type === 'image').map(m => safeUrl(m.url || m.preview_url)).filter((url): url is string => !!url && url.startsWith('https:')))].slice(0, 4),
    item_type: parent ? 'comment' : 'post', media_present: !!item.media_attachments?.length,
    related_comments: (item.related_comments || []).slice(0, 6).map(comment => ({...comment, text: cleanText(comment.text)})),
  };
}
export const reviewKey = (item: Post, parent?: Post) => JSON.stringify(reviewInput(item, parent));

function alignmentVersion(review: Review) {
  return Number(/^christian-alignment-v(\d+)$/.exec(review.christlike?.rubric_version ?? '')?.[1] ?? 0);
}

class ReviewQueue {
  private entries = new Map<string, ReviewEntry>();
  private pending: { key: string; input: ReviewInput }[] = [];
  private active = 0;
  private batchPending: { key: string; input: ReviewInput }[] = [];
  private polling = new Map<string, string>();
  private nextPollAt = new Map<string, number>();
  private pollingBusy = false;
  private pollFailures = new Map<string, number>();
  private batchTimer?: ReturnType<typeof setTimeout>;
  private pollTimer?: ReturnType<typeof setTimeout>;
  private listeners = new Set<() => void>();
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  snapshot = () => this.entries;
  private update(key: string, entry: ReviewEntry) {
    this.entries = new Map(this.entries).set(key, entry);
    this.listeners.forEach(listener => listener());
  }
  seed(item: Post, parent: Post | undefined, result: Review) {
    const key = reviewKey(item, parent);
    const existing = this.entries.get(key);
    if (completedReview(existing?.result) && !completedReview(result)) return;
    if (existing && (existing.status === 'queued' || existing.status === 'checking')) {
      if (!existing.result?.fact_check || !completedReview(existing.result) && completedReview(result)) {
        this.update(key, { ...existing, result });
      }
      return;
    }
    if (completedReview(existing?.result) && result.fact_check) {
      const previousCheck = Date.parse(existing.result.fact_check.checked_at);
      const incomingCheck = Date.parse(result.fact_check.checked_at);
      if (previousCheck > incomingCheck) return;
      // Regrades reuse the original evidence, so their source-check dates are identical.
      if (previousCheck === incomingCheck) {
        // An archive read can recompute the new policy before a grade is persisted.
        const previousPolicy = impactVersion(existing.result);
        const incomingPolicy = impactVersion(result);
        const previousGrade = Date.parse(existing.result.harm_composition?.graded_at ?? '') || previousCheck;
        const incomingGrade = Date.parse(result.harm_composition?.graded_at ?? '') || incomingCheck;
        // A bookmark may predate the context pass over the same saved review.
        const hadContext = !!existing.result.fact_check.context_claim_indices?.length;
        const hasContext = !!result.fact_check.context_claim_indices?.length;
        if (previousPolicy > incomingPolicy) return;
        if (previousPolicy === incomingPolicy) {
          // Scripture can be recomputed from the same evidence independently of the harm grade.
          const keepGrade = hadContext !== hasContext ? hadContext : previousGrade > incomingGrade;
          const previousAlignment = alignmentVersion(existing.result);
          const incomingAlignment = alignmentVersion(result);
          if (keepGrade) {
            if (previousAlignment >= incomingAlignment) return;
            result = {...existing.result, christlike: result.christlike};
          } else if (previousAlignment > incomingAlignment) {
            result = {...result, christlike: existing.result.christlike};
          }
        }
      }
    }
    this.update(key, { status: 'done', result });
  }
  enqueue(item: Post, parent?: Post, refresh = false, regradeOnly = false) {
    if (parent && routineReply(item)) return;
    const key = reviewKey(item, parent);
    const existing = this.entries.get(key);
    if (existing && (['queued', 'checking'].includes(existing.status) || !refresh && completedReview(existing.result))) return;
    // Retrying missing work is a cache-first submission, not a source refresh.
    const fresh = refresh && (!!existing?.result?.fact_check || existing?.result?.error_code === 'review_content_changed');
    this.pollFailures.delete(key);
    this.update(key, { status: 'queued', result: existing?.result?.fact_check ? existing.result : undefined,
      operation: regradeOnly ? 'regrade' : fresh ? 'refresh' : 'review' });
    const job = { key, input: { ...reviewInput(item, parent), use_cache: regradeOnly || !fresh, regrade_only: regradeOnly } };
    if (fresh || regradeOnly) {
      this.pending.push(job);
      this.drain();
    } else {
      this.batchPending.push(job);
      if (!this.batchTimer) this.batchTimer = setTimeout(() => { this.batchTimer = undefined; void this.submit(); }, 25);
    }
  }
  private fail(key: string, code?: string) {
    this.polling.delete(key);
    this.nextPollAt.delete(key);
    const previous = this.entries.get(key)?.result;
    const result: Review = completedReview(previous) ? previous : previous ? { ...previous, error_code: code || 'agent_failed' } : {
      harm: null, content_harm: null, harm_composition: null, fact_check: null,
      error_code: code || 'agent_failed', harm_scope: JSON.parse(key).image_urls?.length ? 'text_and_images' : 'text',
      disposition: 'unavailable', disposition_reason: 'Assessment has not completed.', rubric_version: 'contextual-harm-v2',
    };
    this.update(key, { ...this.entries.get(key), result, status: 'error', error: code && reviewErrors[code] || 'This review is unavailable. Please try again.' });
  }
  private accept(key: string, result: Review) {
    const previous = this.entries.get(key)?.result;
    const retained = completedReview(previous) && !completedReview(result) ? previous : result;
    this.update(key, { ...this.entries.get(key), status: result.error_code ? 'error' : 'done', result: retained,
      error: result.error_code ? reviewErrors[result.error_code] || 'Sources could not be checked. Try again in a minute.' : undefined });
  }
  private async batch(path: string, jobs: { key: string; id: string }[]) {
    try {
      const response = await request<{ items: Record<string, { status: string; result?: Review; phase?: string; error_code?: string; retry_after_seconds?: number }> }>(path, { item_ids: jobs.map(j => j.id) });
      for (const job of jobs) {
        this.pollFailures.delete(job.key);
        const state = response.items[job.id];
        if (state?.status === 'done' && state.result) {
          this.polling.delete(job.key);
          this.nextPollAt.delete(job.key);
          this.accept(job.key, state.result);
        } else if (state?.status === 'pending') {
          this.polling.set(job.key, job.id);
          const waiting = ['quota_wait', 'rate_wait', 'openai_wait'].includes(state.phase || '');
          this.nextPollAt.set(job.key, Date.now() + (waiting ? Math.max(1000, Math.min(60, state.retry_after_seconds || 60) * 1000) : 800));
          this.update(job.key, { ...this.entries.get(job.key), status: 'checking', phase: state.phase, retryAfter: state.retry_after_seconds });
        } else this.fail(job.key, state?.error_code);
      }
    } catch (error) {
      for (const job of jobs) {
        const failures = (this.pollFailures.get(job.key) || 0) + 1;
        if (path.endsWith('/lookup') && failures < 4 && (!(error instanceof APIError) || error.status >= 500)) {
          this.pollFailures.set(job.key, failures);
          this.nextPollAt.set(job.key, Date.now() + 800 * 2 ** failures);
          this.update(job.key, { ...this.entries.get(job.key), status: 'checking', phase: 'reconnecting' });
        } else this.fail(job.key, error instanceof APIError ? error.code : undefined);
      }
    }
  }
  private async submit() {
    const jobs = this.batchPending.splice(0).map(j => ({ key: j.key, id: j.input.item_id! }));
    for (let i = 0; i < jobs.length; i += 100) await this.batch('/reviews/batch', jobs.slice(i, i + 100));
    this.schedulePoll();
  }
  private schedulePoll() {
    if (this.pollingBusy) return;
    if (this.pollTimer) clearTimeout(this.pollTimer);
    this.pollTimer = undefined;
    if (!this.polling.size) return;
    const due = Math.min(...[...this.polling.keys()].map(key => this.nextPollAt.get(key) || 0));
    this.pollTimer = setTimeout(async () => {
      this.pollTimer = undefined;
      this.pollingBusy = true;
      try {
        const jobs = [...this.polling].filter(([key]) => (this.nextPollAt.get(key) || 0) <= Date.now()).map(([key, id]) => ({ key, id }));
        for (let i = 0; i < jobs.length; i += 100) await this.batch('/reviews/lookup', jobs.slice(i, i + 100));
      } finally {
        this.pollingBusy = false;
        this.schedulePoll();
      }
    }, Math.max(800, due - Date.now()));
  }
  private drain() {
    while (this.active < 2 && this.pending.length) {
      const job = this.pending.shift()!;
      this.active++;
      this.update(job.key, { ...this.entries.get(job.key), status: 'checking' });
      const readThenReview = async () => {
        if (job.input.item_id && job.input.use_cache !== false && !job.input.regrade_only) {
          try { return await request<Review>(`/reviews/${encodeURIComponent(job.input.item_id)}`); }
          catch (error) {
            // A real cache failure must not turn into an uncached model request.
            if (!(error instanceof APIError) || !(error.status === 404 || error.code === 'cached_review_missing')) throw error;
          }
        }
        return request<Review>('/review', job.input);
      };
      readThenReview().then(result => this.accept(job.key, result)).catch((error: unknown) => {
        this.update(job.key, { ...this.entries.get(job.key), status: 'error', result: this.entries.get(job.key)?.result,
          error: error instanceof APIError ? error.message : 'This review is unavailable. Please try again.' });
      }).finally(() => { this.active--; this.drain(); });
    }
  }
}
export const reviews = new ReviewQueue();
