import type { Page } from '@playwright/test';
import * as readerFeatures from '../src/readerFeatures';
import type { CommunityLevel, Harm, Post, Review, Verdict } from '../src/types';

export async function selectFeedFilter(page: Page, name: 'With claims' | 'All reviewed' | 'High harm') {
  await page.getByRole('tab', {selected: true}).click();
  await page.getByRole('menu', {name: 'Feed filters'}).getByRole('menuitemradio', {name, exact: true}).click();
}

// Exercise temporarily hidden controls in their own tests, without a runtime switch in the app.
export async function enableReaderFeatures(page: Page, overrides: Partial<Record<keyof typeof readerFeatures, boolean>>) {
  const features = {...readerFeatures, ...overrides};
  await page.route('**/src/readerFeatures.ts*', route => route.fulfill({
    contentType: 'application/javascript',
    body: Object.entries(features).map(([name, enabled]) => `export const ${name} = ${enabled};`).join('\n'),
  }));
}

const author = { id: '107780257626128497', acct: 'realDonaldTrump', display_name: 'Donald J. Trump', verified: true };
export const posts = [
  { id: '501', account: author, created_at: '2026-11-26T07:00:00Z', content_text: '[PREVIEW FIXTURE] Apollo 11 landed humans on the Moon in July 1969. A moment in history, and a reminder of what we can achieve together.', media_attachments: [], replies_count: 1250, reblogs_count: 3400, favourites_count: 21800, url: 'https://truthsocial.com/@realDonaldTrump/posts/501' },
  { id: '500', account: author, created_at: '2026-11-25T23:00:00Z', content_text: '[PREVIEW FIXTURE] A visual post in the reader. The attached illustration is a layout test, not an actual Truth Social post.', media_attachments: [{ id: 'm1', type: 'image', url: 'https://fixtures.invalid/image.svg', description: 'A clearly labeled layout-test illustration of mountains' }], replies_count: 38, reblogs_count: 1210, favourites_count: 19200 },
  { id: '499', account: author, created_at: '2026-11-25T22:00:00Z', content_text: '[PREVIEW FIXTURE] I think exploring space is inspiring. An opinion should be distinguished from a claim that can be checked against sources.', media_attachments: [], replies_count: 12, reblogs_count: 782, favourites_count: 8500 },
];
export function fixtureComment(index: number): Post {
  return {
    id: String(800 + index),
    content_text: `[PREVIEW FIXTURE] Comment ${index + 1}: You are a worthless fool and should be ashamed.`,
    created_at: `2026-11-26T07:${String(index % 60).padStart(2, '0')}:00Z`,
    account: {acct: `reader${index + 1}`, display_name: `Reader ${index + 1}`},
    media_attachments: [],
  };
}
const harm: Harm = { level: 'low', score: 12, ordinal: 1, categories: [], rationale: 'No threat or targeted abuse appears in this fixture.', engine: 'agent', model: 'gpt-6.1-terra', cached: true };
export function review(text: string, images = 0, override?: Verdict): Review {
  const verdict = override || (text.includes('opinion') || text.includes('Comment') ? 'opinion' : 'supported');
  const opinion = verdict === 'opinion';
  const points = verdict === 'disputed' ? 30 : verdict === 'mixed' ? 20 : 0;
  return { harm: { ...harm, score: 12 + points, level: points ? 'medium' : 'low', ordinal: points ? 2 : 1 }, content_harm: { ...harm },
    disposition: 'show', disposition_reason: 'Fixture identified harm.', rubric_version: 'contextual-harm-v2',
    harm_composition: { policy_version: 'impact-v4', status: 'complete', content_score: 12, factuality_risk: points, factuality_adjustment: points, combined_score: 12 + points,
      basis: verdict === 'disputed' || verdict === 'mixed' ? verdict : 'no_adjustment', claim_indices: points ? [0] : [], cached: true,
      explanation: points ? `Cited ${verdict} claims add ${points} points under this scoring policy. Additional distinct claims receive diminishing weights.` : 'No cited disputed or mixed claim adds factuality risk.' },
    harm_scope: images ? 'text_and_images' : 'text', error_code: null,
    fact_check: { content_harm: { score: 12, level: 'low', categories: ['harassment'], rationale: 'Fixture contextual assessment.', images_assessed: !!images,
      findings: [{category: 'harassment', status: 'identified', evidence_from: 'text', excerpt: text.slice(0, 400), target: 'Fixture target', explanation: 'This fixture represents targeted abusive language.', confidence: 'medium', source_urls: [], claim_indices: [], intent_evidence: null, campaign_scope: null}], limitations: ['Only this item and the supplied context were assessed.'] },
      summary: opinion ? 'An expression of personal opinion, not a claim of fact.' : 'A historical statement with supporting source material.', verdict, explanation: opinion ? 'Personal preferences cannot be established as true or false.' : 'The cited NASA source documents the Apollo 11 mission in July 1969.',
      claims: opinion ? [] : [{ claim: points ? '[TEST CLAIM] Apollo 11 landed in 1970.' : 'Apollo 11 landed humans on the Moon in July 1969.', verdict, explanation: 'NASA records the lunar landing on July 20, 1969.', source_urls: ['https://www.nasa.gov/mission/apollo-11/'] }],
      sources: opinion ? [] : [{ url: 'https://www.nasa.gov/mission/apollo-11/', title: 'Apollo 11 — NASA' }],
      checked_at: '2026-11-26T07:00:00Z', cached: true, model: 'gpt-6.1-terra', sources_checked: !opinion, verification_method: opinion ? 'no_external_evidence' : 'web_sources', images_included: images,
      claim_research: verdict === 'unverifiable' ? [{claim_index: 0, status: 'inconclusive', query: 'Public records', sources_reviewed: 1}] : [] } };
}
export async function mockAPI(page: Page, options: { partial?: boolean; imageReply?: boolean; failFeed?: boolean; failReviews?: boolean; delay?: number; verdict?: Verdict; mixedComments?: boolean; unverified?: boolean; failRegrade?: boolean; savedReads?: boolean; quota?: boolean; quotaWaiting?: boolean; savedFirstOnly?: boolean; lookupFailures?: number; retrying?: boolean; savedReviews?: Record<string, Review> } = {}) {
  const stats = { batchCalls: 0, pollCalls: 0, active: 0, maxActive: 0, reviews: [] as string[], feedCalls: 0, commentCalls: 0, regradeCalls: 0, freshCalls: 0, savedReads: 0,
    ratingLookups: [] as string[][], ratingSubmissions: [] as {itemID: string; browser_id: string; level: CommunityLevel}[], ids: [] as string[] };
  const makeReview = async (body: any): Promise<Review> => {
      stats.ids.push(body.item_id);
      const unavailable = {rubric_version: 'contextual-harm-v2', disposition: 'unavailable' as const, disposition_reason: 'A complete fixture review is unavailable.'};
      if (options.quota) return ({...unavailable, harm: null, content_harm: null, harm_composition: null, fact_check: null, error_code: 'review_quota_exhausted', retry_after_seconds: 3600, harm_scope: 'text'});
      if (body.regrade_only) stats.regradeCalls++;
      if (body.use_cache === false) stats.freshCalls++;
      if (body.regrade_only && options.failRegrade) return ({...unavailable, harm: null, content_harm: null, harm_composition: null, fact_check: null, error_code: 'cached_review_missing', harm_scope: 'text'});
      stats.reviews.push(body.text); stats.active++; stats.maxActive = Math.max(stats.active, stats.maxActive);
      await new Promise(resolve => setTimeout(resolve, options.delay || 10));
      stats.active--;
      if (options.failReviews || body.text.includes('Review failed.')) return ({...unavailable, harm: body.image_urls.length ? null : harm, content_harm: body.image_urls.length ? null : harm, harm_composition: null, fact_check: null, error_code: 'agent_failed', harm_scope: body.image_urls.length ? 'text_and_images' : 'text'});
      const result = review(body.text, body.image_urls.length, options.verdict);
      if (options.unverified) {
        result.harm!.score = result.content_harm!.score = 0; result.harm!.level = result.content_harm!.level = 'none';
        result.fact_check!.verdict = 'unverifiable';
        result.fact_check!.claims = [{claim: 'An unresolved fixture claim.', verdict: 'unverifiable', explanation: 'The saved evidence did not settle this claim.', source_urls: []}];
        result.fact_check!.claim_research = [{claim_index: 0, status: 'inconclusive', query: 'Public records', sources_reviewed: 1}];
        result.fact_check!.sources = []; result.fact_check!.sources_checked = false;
        Object.assign(result.fact_check!.content_harm, {score: 0, level: 'none', categories: [], findings: []});
        Object.assign(result.harm_composition!, {content_score: 0, factuality_risk: 0, factuality_adjustment: 0, combined_score: 0, evidence_status: 'gaps', uncertain_claim_indices: [0], evidence_note: 'One claim remains unverified. Uncertainty is not a falsehood finding.'});
      }
      if (body.item_type === 'post' && body.context.startsWith('Author: @realDonaldTrump.')) {
        const c=result.harm_composition!;
        const authority=Math.floor((c.content_score+c.factuality_risk)*.5+.5);
        const total=Math.min(100,c.content_score+c.factuality_risk+authority);
        const factuality = Math.min(c.factuality_risk, total - c.content_score);
        Object.assign(c, {factuality_adjustment: factuality, authority_risk: authority, authority_adjustment: total-c.content_score-factuality, combined_score: total,
          graded_at: '2026-11-26T15:00:00Z', speaker: {role: 'us_president', uplift: .5, basis: 'Fixture author/date attribution.', role_source: 'https://www.whitehouse.gov/administration/donald-j-trump/', potential_reach: 'Presidential authority and potential reach; actual exposure is unknown.'}});
        result.harm!.score=total; result.harm!.level=total>=70?'critical':total>=45?'high':total>=25?'medium':total>=10?'low':'none';
      }
      if (body.text.includes('Benign') || body.text.includes('Uncertain')) {
        result.disposition = 'hide'; result.harm!.score = 0;
      }
      if (body.text.includes('Harmful targeted')) {
        result.fact_check!.content_harm.findings[0].category = 'harassment_campaign';
        result.fact_check!.content_harm.findings[0].campaign_scope = 'mobilization_call';
      }
      return (result);
  };
  const inputs = new Map<string, any>();
  const completed = new Map<string, Review>();
  const queued = new Set<string>();
  const lanes = [Promise.resolve(), Promise.resolve()];
  let lane = 0;
  let lookupFailures = options.lookupFailures || 0;
  const deferred = new Set<string>();
  const remember = (item: any, parent?: any) => inputs.set(item.id, {item_id: item.id, post_id: parent?.id || item.id,
    text: item.content_text, image_urls: (item.media_attachments || []).map((m: any) => m.url), item_type: parent ? 'comment' : 'post',
    context: `Author: @${item.account.acct}. Posted: ${item.created_at}. ${parent ? `Parent post: ${parent.content_text}` : ''}`});
  posts.forEach(p => remember(p));
  await page.route('https://fixtures.invalid/**', route => route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="420"><rect width="800" height="420" fill="#ddd9ef"/><circle cx="630" cy="100" r="46" fill="#f2e8d6"/><path d="M0 400 210 125 430 400M280 420 560 175 850 420" fill="#ada5cb"/><path d="m143 215 67-90 75 97-70-30z" fill="#f7f5fb"/><text x="36" y="45" font-family="sans-serif" font-size="17" fill="#736a91">LAYOUT FIXTURE · NOT A REAL POST</text></svg>' }));
  const ratings = new Map<string, Map<string, CommunityLevel>>();
  function ratingSummary(id: string, browser?: string) {
    const votes = ratings.get(id);
    const counts = {none: 0, low: 0, moderate: 0, high: 0};
    votes?.forEach(level => counts[level]++);
    return {counts, total: votes?.size ?? 0, your_rating: browser && votes?.get(browser) || null};
  }
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/reviews/batch' || url.pathname === '/api/reviews/lookup') {
      const submit = url.pathname.endsWith('/batch');
      if (submit) stats.batchCalls++; else stats.pollCalls++;
      if (!submit && lookupFailures-- > 0) return route.fulfill({status: 503, json: {detail: {code: 'relay_failed'}}});
      const items: Record<string, unknown> = {};
      for (const id of route.request().postDataJSON().item_ids) {
        const input = inputs.get(id);
        if (submit && completed.get(id)?.error_code) { completed.delete(id); queued.delete(id); }
        if (!input) { items[id] = {status: 'error', error_code: 'review_item_unknown'}; continue; }
        if (options.quotaWaiting && id === '501') {
          queued.add(id);
          deferred.add(id);
          items[id] = {status: 'pending', phase: 'openai_wait', retry_after_seconds: 3600};
          continue;
        }
        if (!options.quotaWaiting && !submit && deferred.has(id)) {
          completed.set(id, review(input.text, input.image_urls.length));
          deferred.delete(id);
        }
        if ((options.savedReads || options.savedFirstOnly && id === '501') && !completed.has(id)) {
          stats.savedReads++;
          const result = options.savedReviews?.[id] || review(input.text, input.image_urls.length);
          result.fact_check!.model = 'nvidia/nemotron-3.5-super-vl:free';
          result.fact_check!.provider = 'openrouter_free';
          result.fact_check!.evidence_quotes = [{claim_index: 0, source_url: 'https://www.nasa.gov/mission/apollo-11/', quote: 'The lunar landing took place on July 20, 1969.'}];
          result.fact_check!.evidence_audit = [{url: 'https://www.nasa.gov/mission/apollo-11/', retrieved_at: '2026-11-26T07:00:00Z', content_sha256: 'fixture', kind: 'page'}];
          completed.set(id, result);
        }
        if (submit && !completed.has(id) && !queued.has(id)) {
          queued.add(id);
          const slot = lane++ % 2;
          lanes[slot] = lanes[slot].then(async () => { completed.set(id, await makeReview(input)); });
        }
        items[id] = completed.has(id) ? {status: 'done', result: completed.get(id)} : {status: 'pending', phase: options.retrying ? 'retrying' : 'sources', retry_after_seconds: options.retrying ? 60 : undefined};
      }
      return route.fulfill({json: {items}});
    }
    if (url.pathname.startsWith('/api/reviews/')) {
      stats.savedReads++;
      const post = posts.find(p => url.pathname.endsWith('/' + p.id));
      if (options.savedReads && post) {
        const result = options.savedReviews?.[post.id] || review(post.content_text, post.media_attachments.length);
        result.fact_check!.model = 'nvidia/nemotron-3.5-super-vl:free';
        result.fact_check!.provider = 'openrouter_free';
        result.fact_check!.evidence_quotes = [{claim_index: 0, source_url: 'https://www.nasa.gov/mission/apollo-11/', quote: 'The lunar landing took place on July 20, 1969.'}];
        result.fact_check!.evidence_audit = [{url: 'https://www.nasa.gov/mission/apollo-11/', retrieved_at: '2026-11-26T07:00:00Z', content_sha256: 'fixture', kind: 'page'}];
        return route.fulfill({json: result});
      }
      return route.fulfill({status: 409, json: {detail: {code: 'cached_review_missing'}}});
    }
    if (url.pathname === '/api/community/ratings/lookup') {
      const {item_ids, browser_id} = route.request().postDataJSON() as {item_ids: string[]; browser_id?: string};
      stats.ratingLookups.push(item_ids);
      return route.fulfill({json: {items: Object.fromEntries(item_ids.map(id => [id, ratingSummary(id, browser_id)]))}});
    }
    const itemID = url.pathname.match(/^\/api\/community\/ratings\/(\d+)$/)?.[1];
    if (itemID) {
      const submission = route.request().postDataJSON() as {browser_id: string; level: CommunityLevel};
      stats.ratingSubmissions.push({itemID, ...submission});
      const votes = ratings.get(itemID) ?? new Map<string, CommunityLevel>();
      votes.set(submission.browser_id, submission.level);
      ratings.set(itemID, votes);
      return route.fulfill({json: ratingSummary(itemID, submission.browser_id)});
    }
    if (url.pathname === '/api/editorial/feed') return route.fulfill({json: {items: [], next_cursor: null}});
    if (url.pathname === '/api/feed') {
      stats.feedCalls++;
      if (options.failFeed) return route.fulfill({ status: 502, json: { detail: { code: 'relay_failed' } } });
      return route.fulfill({ json: { posts: url.searchParams.has('max_id') ? [posts[2]] : posts.slice(0, 2), next_cursor: url.searchParams.has('max_id') ? null : '500', account: 'realDonaldTrump' } });
    }
    if (url.pathname.endsWith('/review-candidates')) {
      stats.commentCalls++;
      const n = options.mixedComments ? 6 : options.partial || options.imageReply ? 2 : 100;
      const mixed = ['Thank you, sir!', '#MAGA 🇺🇸', '[PREVIEW FIXTURE] Benign policy disagreement.', '[PREVIEW FIXTURE] Harmful targeted campaign.', '[PREVIEW FIXTURE] Uncertain interpretation.', '[PREVIEW FIXTURE] Review failed.'];
      const comments = Array.from({length: n}, (_, i) => {
        const comment = fixtureComment(i);
        if (options.mixedComments) comment.content_text = mixed[i];
        return comment;
      });
      if (options.imageReply) {
        comments[1] = {...comments[1], content_text: '', media_attachments: posts[1].media_attachments};
      }
      comments.forEach(c => remember(c, posts[0]));
      return route.fulfill({ json: { post_id: '501', comments, comments_total: 1250, comments_fetched: n, comments_returned: n, comments_skipped: 0, comments_coverage: { complete: false, pages_fetched: options.partial ? 1 : 3, stop_reason: options.partial ? 'upstream_error' : 'comment_limit', error_code: options.partial ? 'truth_failed' : null } } });
    }
    if (url.pathname === '/api/review') {
      const body = route.request().postDataJSON();
      return route.fulfill({ json: await makeReview(body) });
    }
    return route.fulfill({ status: 404, json: { detail: { code: 'not_found' } } });
  });
  return stats;
}
