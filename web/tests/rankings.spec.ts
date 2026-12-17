import { readFile } from 'node:fs/promises';
import { test, expect, type Page } from '@playwright/test';
import { enableReaderFeatures, fixtureComment, mockAPI, posts, review } from './fixtures';
import { expectCardJudgement, expectCardRatings, expectCardTeaching } from './cardAssertions';
import { captureReceiptPaints, type RecordedWindow } from './receiptPaints';
import type { ChristianObservation, RankingEntry, Rankings } from '../src/types';
import saved from './fixtures/saved-claim-passages.json' with { type: 'json' };

function fixture(): Rankings {
  const post = (index: number): RankingEntry => ({rank: index + 1, item: posts[index], parent: null, review: review(posts[index].content_text, 0, 'disputed'), factuality_points: 30,
    disputed_claims: 1, mixed_claims: 0, unverified_claims: 0, harmful_comments: 0, avatar_available: false});
  const comment = {...posts[0], id: '800', url: 'https://truthsocial.com/@fixture_reader/posts/800', content_text: '[PREVIEW FIXTURE] You are a worthless fool and should be ashamed.', account: {id: '42', acct: 'fixture_reader', display_name: 'Fixture Reader', avatar: 'https://fixtures.invalid/avatar.svg'}, replies_count: 0};
  const shared = post(0);
  return {untruthful_posts: [shared], harmful_posts: [shared, post(1)], commenters: [{...post(0), item: comment, parent: posts[0], review: review(comment.content_text, 0, 'opinion'), factuality_points: 0, disputed_claims: 0, harmful_comments: 4, avatar_available: true}],
    coverage: {posts_observed: 4, posts_reviewed: 3, comments_observed: 100, comments_reviewed: 80, excluded_reviews: 21, harmful_commenters: 1, oldest_post: posts[2].created_at, newest_post: posts[0].created_at},
    generated_at: '2026-11-26T12:00:00Z', scope: 'Saved reviews only; first 100 comments per opened thread. Not an all-time ranking.',
    methodology: {untruthful: 'Disputed, mixed and unsupported claims rank by factuality risk.', harmful: 'Combined harm includes content, factuality and authority.', commenters: 'One entry per account, using the highest-harm saved comment. Not a character assessment.'}};
}

function rankedCommenters(total: number) {
  const rankings = fixture();
  const rows = Array.from({length: total}, (_, index) => {
    const item = fixtureComment(index);
    return {...rankings.commenters[0], rank: index + 1, item, review: review(item.content_text)};
  });
  rankings.coverage.harmful_commenters = total;
  return {first: {...rankings, commenters: rows.slice(0, 20), commenters_next_cursor: 'a'.repeat(64)}, rows};
}

async function openArchivedReview(page: Page, {item, review}: RankingEntry) {
  await page.route(`**/api/editorial/posts/${item.id}`, route => route.fulfill({json: {item, review}}));
  await page.goto(`/#post-${item.id}`);
  await page.getByTestId('post-card').getByRole('button', {name: 'Review & sources'}).click();
}

test('a post and its reply keep independent community ratings across the Hall, thread, bookmarks and archive', async ({page}) => {
  await enableReaderFeatures(page, {showCommunityRatings: true});
  const stats = await mockAPI(page, {savedReads: true, partial: true});
  const rankings = fixture();
  const post = posts[0];
  const reply = fixtureComment(0);
  const replyReview = review(reply.content_text);
  Object.assign(rankings.commenters[0], {item: reply, review: replyReview});
  await page.route('**/api/rankings', route => route.fulfill({json: rankings}));
  await page.route('**/api/editorial/posts/501', route => route.fulfill({json: {item: post, review: review(post.content_text)}}));
  await page.route('**/api/editorial/posts/501/comments/800', route => route.fulfill({json: {item: reply, parent: post, review: replyReview}}));
  const ratings = (selector: string) => page.locator(selector).getByRole('group', {name: 'Community harm rating'}).first();
  async function expectVote(selector: string, name: string) {
    const group = ratings(selector);
    await expect(group.getByText('1 community rating', {exact: true})).toBeVisible();
    await expect(group.getByRole('button', {name, exact: true})).toHaveAttribute('aria-pressed', 'true');
  }
  await page.goto('/#hall-of-claims');
  await ratings('#ranked-item-501').getByRole('button', {name: 'Moderate'}).click();
  await expectVote('#ranked-item-501', 'Moderate');
  await page.getByRole('link', {name: 'Home', exact: true}).click();
  const home = page.locator('#post-501');
  await expect(ratings('#post-501').getByRole('button', {name: 'Moderate'})).toHaveAttribute('aria-pressed', 'true');
  await home.getByRole('button', {name: 'Bookmark post'}).click();
  await home.getByRole('button', {name: 'Show first 100 comments'}).click();
  const thread = home.getByTestId('thread');
  await expect(thread.getByRole('heading', {name: 'Flagged replies 2'})).toBeVisible();
  const coverage = thread.locator('.thread-coverage');
  const progress = coverage.getByText('2 of 2 eligible replies reviewed');
  await expect(progress).toBeHidden();
  await coverage.locator('summary').click();
  await expect(progress).toBeVisible();
  await ratings('#comment-800').getByRole('button', {name: 'High'}).click();
  await expectVote('#comment-800', 'High');
  await page.getByRole('link', {name: 'Bookmarks', exact: true}).click();
  await expectVote('#post-501', 'Moderate');
  await ratings('#post-501').getByRole('button', {name: 'Low'}).click();
  await expectVote('#post-501', 'Low');
  await page.goto('/#post-501');
  await page.reload();
  await expectVote('#post-501', 'Low');
  await page.goto('/#post-501/comment-800');
  await expectVote('#comment-800', 'High');
  await page.getByRole('link', {name: 'Hall of Claims', exact: true}).click();
  await page.getByRole('tab', {name: 'Commenters'}).click();
  await expectVote('#ranked-item-800', 'High');
  expect(stats.ratingSubmissions.map(vote => vote.itemID)).toEqual(['501', '800', '501']);
});

test('Hall shares its filtered tab, explains tied scores and jumps to a stable phone rank', async ({page}) => {
  await mockAPI(page);
  const rankings = fixture();
  const template = rankings.untruthful_posts[0];
  const rows = Array.from({length: 12}, (_, index): RankingEntry => {
    const id = String(900 - index);
    const text = (index % 2 ? 'TARIFFS JOBS TAXES PRICES COURTS' : 'The original wording') + ' in the weekly report.';
    const scored = review(text, 0, 'disputed');
    Object.assign(scored.harm!, {score: 100, level: 'critical'});
    const risk = 51 - Math.floor(index / 2);
    Object.assign(scored.harm_composition!, {content_score: 55, factuality_risk: risk, factuality_adjustment: 45, combined_score: 100});
    return {...template, rank: index + 1, item: {...template.item, id, content_text: text,
      account: {...template.item.account, display_name: 'A name long enough to wrap on a phone'}},
      review: scored, factuality_points: risk};
  });
  rankings.untruthful_posts = rankings.harmful_posts = rows;
  await page.route('**/api/rankings', route => route.fulfill({json: rankings}));
  await page.route('**/api/editorial', route => route.fulfill({json: {weeks: [], callbacks: {}}}));
  await page.setViewportSize({width: 390, height: 844});
  await page.goto('/#hall-of-claims');
  const first = page.getByTestId('ranked-card').first();
  await expectCardRatings(first, '100/100', 'Disputed', '51/60');
  const size = await first.locator('.rank-score-value strong').evaluate(el => getComputedStyle(el).fontSize);
  await expect(first.locator('.rank-factuality-risk strong')).toHaveCSS('font-size', size);
  await page.getByRole('tab', {name: 'Harmful posts'}).click();
  await expect(page.getByText('Ties use higher factuality risk, then newest post ID.')).not.toBeVisible();
  await page.getByLabel('Method and coverage', {exact: true}).click();
  await expect(page.getByText('Ties use higher factuality risk, then newest post ID.')).toBeVisible();
  await page.getByLabel('Method and coverage', {exact: true}).click();
  await expectCardRatings(first, '100/100', 'Disputed', '51/60');
  await page.getByText('Filter & jump', {exact: true}).click();
  await page.getByRole('button', {name: 'ALL CAPS Alert 6'}).click();
  await expect(page).toHaveURL(/#hall-of-claims\?tab=harmful&tag=all-caps-alert$/);
  await page.reload();
  await expect(page.getByRole('tab', {name: 'Harmful posts'})).toHaveAttribute('aria-selected', 'true');
  await page.locator('summary').filter({hasText: 'ALL CAPS Alert'}).click();
  await expect(page.getByRole('button', {name: 'ALL CAPS Alert 6'})).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('ranked-card')).toHaveCount(6);
  await expect(page.locator('.rank-number')).toHaveText(['#2', '#4', '#6', '#8', '#10', '#12']);
  await page.getByRole('combobox', {name: 'Jump to rank'}).selectOption(rows[11].item.id);
  await expect(page.getByTestId('ranked-card').last()).toBeFocused();
  expect(await page.locator('.rank-number').evaluateAll(nodes => nodes.every(node => {
    const range = document.createRange(); range.selectNodeContents(node);
    return new Set(Array.from(range.getClientRects(), rect => Math.round(rect.top))).size === 1;
  }))).toBeTruthy();
  await page.getByTestId('ranked-card').last().getByRole('button', {name: 'Review & sources'}).click();
  await page.getByRole('dialog').getByText('Review details', {exact: true}).click();
  await expect(page.getByRole('region', {name: 'Why it ranked'})).toContainText('Higher post IDs rank first');
  await page.goBack();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByTestId('ranked-card')).toHaveCount(6);
});

test('the same post opens its own rank reason in each category and leaves it behind in the archive', async ({page}) => {
  await mockAPI(page);
  const rankings = fixture();
  const samePost = rankings.untruthful_posts[0];
  Object.assign(samePost.review.fact_check!, {explanation: 'The public ledger contradicts the date in this post.'});
  samePost.review.fact_check!.content_harm.rationale = 'This statement targets the people asking for the record.';
  samePost.review.christlike = {verdict: 'in_tension', rubric_version: 'fixture', signals: [{
    behavior: 'Reviewing a contested date', trait: 'truthful_speech', source: 'reviewed_claim', direction: 'clashes',
    excerpt: samePost.review.fact_check!.claims[0].claim, application: 'Compare the date against the original mission ledger.',
    scripture: {reference: 'Exodus 23:1', teaching: 'Avoid false reports.', url: 'https://ebible.org/eng-web/EXO23.htm#V1'},
  }]};
  const tied = rankings.harmful_posts[1];
  rankings.harmful_posts = [{...tied, rank: 1, item: {...tied.item, id: '502'}}, {...samePost, rank: 2}];
  await page.route('**/api/rankings', route => route.fulfill({json: rankings}));
  await page.route('**/api/editorial/posts/501', route => route.fulfill({json: {item: samePost.item, review: samePost.review}}));
  await page.goto('/#top20');
  const shared = page.locator('#ranked-item-501');
  await expect(shared).toHaveAccessibleName('Rank 1, post by @realDonaldTrump');
  await expectCardRatings(shared, '42/100', 'Disputed', '30/60');
  const scores = await shared.locator('.card-ratings').innerText();
  await expectCardTeaching(shared, 'You shall not spread a false report.', 'Exodus 23:1', 'https://ebible.org/eng-web/EXO23.htm#V1', 'Rebuke');
  await expect(shared).not.toContainText(samePost.review.fact_check!.explanation);
  const opener = shared.getByRole('button', {name: 'Review & sources'});
  await opener.press('Enter');
  const detail = page.getByRole('dialog');
  const reason = detail.getByRole('region', {name: 'Why it ranked'});
  await expect(reason).toBeHidden();
  await detail.getByText('Review details', {exact: true}).click();
  await expect(reason).toContainText('#1 · Pravda');
  await expect(reason).not.toContainText(samePost.review.fact_check!.explanation);
  await expect(reason).toContainText('30/60');
  await expect(reason).not.toContainText(samePost.review.fact_check!.content_harm.rationale);
  await page.keyboard.press('Escape');
  await expect(opener).toBeFocused();
  await page.getByRole('tab', {name: 'Harmful posts'}).click();
  await expect(page.getByTestId('ranked-card')).toHaveCount(2);
  await expect(shared).toHaveAccessibleName('Rank 2, post by @realDonaldTrump');
  await expectCardRatings(shared, '42/100', 'Disputed', '30/60');
  await expect(shared.locator('.card-ratings')).toHaveText(scores, {useInnerText: true});
  await expectCardTeaching(shared, 'You shall not spread a false report.', 'Exodus 23:1', 'https://ebible.org/eng-web/EXO23.htm#V1', 'Rebuke');
  await shared.getByTestId('harm-meter').click();
  await expect(reason).toBeHidden();
  await detail.getByText('Review details', {exact: true}).click();
  await expect(reason).toContainText('#2 · Harmful posts');
  await expect(reason).not.toContainText(samePost.review.fact_check!.content_harm.rationale);
  await expect(reason).not.toContainText(samePost.review.fact_check!.explanation);
  await expect(reason).toContainText('30/60');
  await expect(reason).toContainText('Higher post IDs rank first');
  await detail.getByRole('button', {name: 'Close review'}).click();
  await shared.getByRole('link', {name: /Open post from/}).click();
  const archived = page.getByTestId('post-card');
  await expect(page.getByRole('heading', {name: 'Archived post'})).toBeVisible();
  await expectCardRatings(archived, '42/100', 'Disputed', '30/60');
  await expect(archived.locator('.card-ratings')).toHaveText(scores, {useInnerText: true});
  await archived.getByRole('button', {name: 'Review & sources'}).click();
  await expect(detail).toHaveAccessibleName('Review & sources');
  await detail.getByText('Review details', {exact: true}).click();
  await expect(detail.getByRole('heading', {name: 'Why it ranked'})).toHaveCount(0);
});

test('an older Hall snapshot keeps its rank reason but shows the latest risk when combined harm is capped', async ({page}) => {
  const stats = await mockAPI(page);
  const rankings = fixture();
  const row = rankings.untruthful_posts[0];
  Object.assign(row.review.harm!, {score: 100, level: 'critical'});
  Object.assign(row.review.harm_composition!, {
    content_score: 75, combined_score: 100, factuality_adjustment: 25, graded_at: '2026-11-26T08:00:00Z',
  });
  const updated = structuredClone(row.review);
  Object.assign(updated.harm_composition!, {factuality_risk: 40, graded_at: '2026-11-26T13:00:00Z'});
  await page.route('**/api/editorial/posts/501', route => route.fulfill({json: {item: row.item, review: updated}}));
  await page.route('**/api/rankings', route => route.fulfill({json: rankings}));
  await page.goto('/#post-501');
  await expectCardRatings(page.locator('#post-501'), '100/100', 'Disputed', '40/60');
  await page.getByRole('link', {name: 'Hall of Claims', exact: true}).click();
  const ranked = page.locator('#ranked-item-501');
  await expectCardRatings(ranked, '100/100', 'Disputed', '40/60');
  await expect(page.getByText('A review changed. Refresh to update the rankings.')).toBeVisible();
  await ranked.getByRole('button', {name: 'Review & sources'}).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByText('Review details', {exact: true}).click();
  await expect(dialog.getByRole('region', {name: 'Why it ranked'})).toContainText('30/60 factuality risk');
  expect(stats.reviews).toHaveLength(0);
});

test('top20 is read only and supports categories, avatars and review details', async ({page}, info) => {
  const stats = await mockAPI(page);
  const rankings = fixture();
  const commenter = rankings.commenters[0];
  commenter.commenter_pattern = {kind: 'recurring_harm', count: 3};
  Object.assign(commenter.review.harm!, {score: 41, level: 'medium'});
  const reads: (string | null)[] = [];
  await page.route(/\/api\/rankings(?:\?.*)?$/, route => {
    reads.push(new URL(route.request().url()).searchParams.get('refresh'));
    return route.fulfill({json: rankings});
  });
  await page.goto('/#top20');
  await expect(page.getByRole('tab', {name: 'Pravda', exact: true})).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('ranked-card')).toHaveCount(1);
  await expect(page.getByText('1 of 3 reviewed posts', {exact: true})).toBeVisible();
  await expect(page.getByLabel('Review coverage')).not.toBeVisible();
  await page.getByRole('tab', {name: 'Commenters', exact: true}).click();
  const card = page.getByTestId('ranked-card');
  await expect(card).toHaveCount(1);
  await expect(card).toHaveAccessibleName('Rank 1, comment by @fixture_reader');
  await expect(card.getByRole('heading', {name: 'Fixture Reader'})).toBeVisible();
  await expect(card.getByRole('link', {name: '@fixture_reader', exact: true})).toBeVisible();
  await expect(card.locator('.avatar img')).toHaveAttribute('src', 'https://fixtures.invalid/avatar.svg');
  await expectCardRatings(card, '41/100', 'Unverifiable opinion');
  await expect(card).not.toContainText(/Recurrens|Across threads|Why it ranked|4 harmful comments/);
  await expect(card.getByTestId('harm-meter')).toContainText('Moderate harm');
  await expect(card).toContainText('You are a worthless fool and should be ashamed.');
  await expect(page.getByText('1 qualifying account', {exact: true})).toBeVisible();
  await page.getByLabel('Method and coverage', {exact: true}).click();
  await expect(page.getByLabel('Review coverage')).toBeVisible();
  await expect(page.getByText('Not a character assessment.', {exact: false})).toBeVisible();
  await expect(page.getByLabel('Latin badge glossary').locator('dt')).toHaveText(['Vanus (fruitless)', 'Inanis (empty)', 'Maculatus (stained)', 'Recurrens (recurring)']);
  await page.screenshot({path: info.outputPath('ranked-commenters.png'), fullPage: true});
  const reviewButton = card.getByRole('button', {name: 'Review & sources'});
  await expect(reviewButton).toHaveText('Review & sources');
  await card.getByRole('button', {name: 'More actions'}).click();
  await expect(card.getByRole('link', {name: 'Original reply on Truth Social'})).toBeVisible();
  await card.getByRole('button', {name: 'More actions'}).click();
  await reviewButton.click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.getByRole('dialog').getByTestId('actual-truth')).toBeVisible();
  await page.getByRole('dialog').getByText('Review details', {exact: true}).press('Enter');
  const reason = page.getByRole('dialog').getByRole('region', {name: 'Why it ranked'});
  await expect(reason).toContainText('4 qualifying replies in this account’s reviewed sample');
  await expect(reason).toContainText('Reviewed threads with moderate or higher harm · 3');
  await expect(reason.getByRole('heading', {name: 'Reply pattern · Recurrens (recurring)'})).toBeVisible();
  const score = page.getByRole('dialog').locator('.score-details');
  await expect(score).not.toHaveAttribute('open');
  await expect(score.locator('.score-rationale')).not.toBeVisible();
  await score.getByText('Score calculation', {exact: true}).focus();
  await page.keyboard.press('Enter');
  await expect(score).toHaveAttribute('open');
  await expect(score.locator('.score-rationale')).toBeVisible();
  await expect(score.locator('summary')).toBeFocused();
  await page.screenshot({path: info.outputPath('expanded-score-explanation.png')});
  await page.getByRole('button', {name: 'Close review'}).click();
  await expect(reviewButton).toBeFocused();
  await card.getByTestId('harm-meter').click();
  const reopened = page.getByRole('dialog');
  await expect(reopened.getByRole('button', {name: 'Close review'})).toBeFocused();
  await expect(reopened.getByTestId('actual-truth')).toBeInViewport();
  await expect(reopened.locator('.review-appendix')).not.toHaveAttribute('open');
  await expect(score).not.toHaveAttribute('open');
  await page.getByRole('button', {name: 'Close review'}).click();
  await page.getByRole('button', {name: 'Refresh saved rankings'}).click();
  await expect.poll(() => reads).toEqual([null, 'true']);
  expect(stats.feedCalls).toBe(0); expect(stats.commentCalls).toBe(0); expect(stats.reviews).toHaveLength(0); expect(stats.batchCalls).toBe(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
  await page.getByRole('tab', {name: 'Commenters', exact: true}).focus();
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByRole('tab', {name: 'Harmful posts'})).toBeFocused();
  await expect(page.getByRole('tab', {name: 'Harmful posts'})).toHaveAttribute('aria-selected', 'true');
});

test('Hall appends ranked commenters across pages, keeps them across tabs and resets on refresh', async ({page}) => {
  const stats = await mockAPI(page);
  const {first, rows} = rankedCommenters(41);
  const afterForty = 'b'.repeat(64);
  const cursors: (string | null)[] = [];
  await page.route(/\/api\/rankings(?:\?.*)?$/, route => route.fulfill({json: first}));
  await page.route(/\/api\/rankings\/commenters(?:\?.*)?$/, route => {
    const cursor = new URL(route.request().url()).searchParams.get('cursor');
    cursors.push(cursor);
    const json = cursor === first.commenters_next_cursor
      ? {items: rows.slice(20, 40), next_cursor: afterForty}
      : {items: rows.slice(40), next_cursor: null};
    return route.fulfill({json});
  });

  await page.goto('/#hall-of-claims?tab=commenters');
  const cards = page.getByTestId('ranked-card');
  const more = page.getByRole('button', {name: 'Load more commenters'});
  await expect(cards).toHaveCount(20);
  await more.press('Enter');
  await expect(cards).toHaveCount(40);
  await expect(cards.nth(20)).toHaveAccessibleName('Rank 21, comment by @reader21');
  await expect(cards.nth(20)).toBeFocused();
  await expect(cards.nth(20)).toBeInViewport();
  await page.getByRole('tab', {name: 'Harmful posts'}).click();
  await expect(more).toBeHidden();
  await page.getByRole('tab', {name: 'Commenters'}).click();
  await expect(cards).toHaveCount(40);
  await more.click();
  await expect(cards.locator('.rank-number')).toHaveText(rows.map(row => '#' + row.rank));
  await expect(more).toBeHidden();
  await cards.last().getByRole('button', {name: 'Review & sources'}).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByText('Review details', {exact: true}).click();
  await expect(dialog.getByRole('region', {name: 'Why it ranked'})).toContainText('#41');
  await page.keyboard.press('Escape');
  await page.getByRole('button', {name: 'Refresh saved rankings'}).click();
  await expect(cards).toHaveCount(20);
  await expect(more).toBeVisible();
  expect(cursors).toEqual([first.commenters_next_cursor, afterForty]);
  expect(stats.batchCalls).toBe(0);
  expect(stats.reviews).toHaveLength(0);
});

test('Back from a commenter profile restores the original position past rank 20', async ({page}) => {
  await mockAPI(page);
  const {first, rows} = rankedCommenters(21);
  const row = rows[20];
  await page.route('**/api/rankings', route => route.fulfill({json: first}));
  await page.route('**/api/rankings/commenters?*', route => route.fulfill({json: {items: [row], next_cursor: null}}));
  await page.route('**/api/editorial/commenters/*', route => route.fulfill({
    json: {account: row.item.account, items: [row], total: 1, next_cursor: null},
  }));
  await page.goto('/#hall-of-claims?tab=commenters');
  await page.getByRole('button', {name: 'Load more commenters'}).click();
  const profile = page.getByRole('link', {name: '@reader21', exact: true});
  await profile.click();
  await expect(page.getByTestId('comment')).toContainText(row.item.content_text);
  await page.getByRole('button', {name: 'Back', exact: true}).click();
  await expect(profile).toBeFocused();
  await expect(profile).toBeInViewport();
});

test('Hall retains the first page on a failed continuation and refreshes an expired ranking', async ({page}) => {
  await mockAPI(page);
  const {first, rows} = rankedCommenters(21);
  const newCursor = 'c'.repeat(64);
  const cursors: (string | null)[] = [];
  await page.route(/\/api\/rankings(?:\?.*)?$/, route => {
    const refreshed = new URL(route.request().url()).searchParams.get('refresh');
    return route.fulfill({json: refreshed ? {...first, commenters_next_cursor: newCursor} : first});
  });
  await page.route(/\/api\/rankings\/commenters(?:\?.*)?$/, route => {
    cursors.push(new URL(route.request().url()).searchParams.get('cursor'));
    if (cursors.length === 1) return route.fulfill({status: 503, json: {detail: {code: 'cache_unavailable'}}});
    if (cursors.length === 2) return route.fulfill({status: 409, json: {detail: {code: 'rankings_changed'}}});
    return route.fulfill({json: {items: rows.slice(20), next_cursor: null}});
  });
  await page.goto('/#hall-of-claims?tab=commenters');
  const cards = page.getByTestId('ranked-card');
  const more = page.getByRole('button', {name: 'Load more commenters'});
  await more.click();
  const retry = page.getByRole('button', {name: 'Try again'});
  await expect(retry).toBeVisible();
  await expect(cards).toHaveCount(20);
  await retry.click();
  const refresh = page.getByRole('button', {name: 'Refresh rankings', exact: true});
  await expect(refresh).toBeVisible();
  await expect(cards).toHaveCount(20);
  await refresh.click();
  await more.click();
  await expect(cards).toHaveCount(21);
  expect(cursors).toEqual([first.commenters_next_cursor, first.commenters_next_cursor, newCursor]);
});

test('Hall names and avatars open the local profile by account ID and return to that rank', async ({page, isMobile}) => {
  const stats = await mockAPI(page);
  const rankings = fixture();
  const row = rankings.commenters[0];
  const account = {...row.item.account, acct: 'new_handle', display_name: 'New name'};
  await page.route('**/api/rankings', route => route.fulfill({json: rankings}));
  await page.route('**/api/editorial/commenters/*', route => {
    expect(decodeURIComponent(new URL(route.request().url()).pathname)).toBe('/api/editorial/commenters/id:42');
    return route.fulfill({json: {account, items: [row], total: 1, next_cursor: null}});
  });
  await page.goto('/#hall-of-claims?tab=commenters');
  const card = page.getByTestId('ranked-card');
  const avatar = card.getByRole('link', {name: 'Commenter profile'});
  if (!isMobile) {
    await card.getByTestId('harm-meter').hover();
    await expect(page.getByRole('tooltip')).toBeVisible();
  }
  for (const name of ['Fixture Reader', '@fixture_reader', 'Commenter profile']) {
    await expect(card.getByRole('link', {name, exact: true})).toHaveAttribute('href', '#commenter/id:42');
  }
  await avatar.click();
  await expect(page).toHaveURL(/#commenter\/id:42$/);
  await expect(page.getByRole('heading', {name: 'New name'})).toBeVisible();
  await expect(page.getByText('1 flagged reply')).toBeVisible();
  await expect(page.getByRole('link', {name: '@new_handle on Truth Social'})).toHaveAttribute('href', 'https://truthsocial.com/@new_handle');
  await expect(page.getByTestId('comment')).toContainText(row.item.content_text);
  await page.getByRole('button', {name: 'Back', exact: true}).click();
  await expect(page.getByRole('tab', {name: 'Commenters', exact: true})).toHaveAttribute('aria-selected', 'true');
  await expect(avatar).toBeFocused();
  expect(stats.batchCalls).toBe(0);
  expect(stats.reviews).toHaveLength(0);
});

test('top20 navigation and empty/error states stay explicit', async ({page}) => {
  const stats = await mockAPI(page);
  let fail = true;
  await page.route(/\/api\/rankings(?:\?.*)?$/, route => fail ? route.fulfill({status: 503, json: {detail: {code: 'cache_unavailable'}}}) : route.fulfill({json: {...fixture(), untruthful_posts: [], harmful_posts: [], commenters: []}}));
  await page.goto('/');
  await expect(page.getByTestId('post-card')).toHaveCount(2);
  await expect(page.locator('.feed-header')).not.toContainText('2 reviewed posts');
  const before = stats.reviews.length;
  await page.getByRole('link', {name: 'Hall of Claims', exact: true}).filter({visible: true}).click();
  await expect(page.getByRole('alert')).toContainText('Rankings unavailable');
  fail = false;
  await page.getByRole('button', {name: 'Try again', exact: true}).click();
  await expect(page.getByRole('heading', {name: 'No qualifying claims'})).toBeVisible();
  await page.getByRole('tab', {name: 'Commenters'}).click();
  await expect(page.getByRole('heading', {name: 'No qualifying replies'})).toBeVisible();
  expect(stats.reviews.length).toBe(before);
  await page.reload();
  await expect(page.getByRole('heading', {name: 'Hall of Claims', exact: true})).toBeVisible();
  expect(stats.feedCalls).toBe(1);
});

test('every ranking shows and exports the complete attributed original from the card', async ({page}, info) => {
  const stats = await mockAPI(page);
  const data = fixture();
  const post = data.untruthful_posts[0];
  const comment = data.commenters[0];
  for (const [row, kind] of [[post, 'post'], [comment, 'comment']] as const) {
    const original = [`Opening ${kind} paragraph.`, 'This wording came from the original. '.repeat(45).trim(), `Closing ${kind} paragraph.`].join('\n\n');
    row.item = {...row.item, content_text: original};
    row.review = review(original, 0, 'disputed');
    row.factuality_points = 30;
  }
  data.harmful_posts = [post];
  const legacyText = 'This is the complete original reply from the legacy record.';
  const legacyComment: RankingEntry = {...comment, rank: 2, parent: null, review: review(legacyText), factuality_points: 0, item: {
    ...comment.item, id: '801', content_text: legacyText, url: 'https://truthsocial.com/@legacy_reader/posts/801', account: {acct: 'legacy_reader'},
  }};
  data.commenters.push(legacyComment);
  await page.route('**/api/rankings', route => route.fulfill({json: data}));
  await page.addInitScript(captureReceiptPaints);
  await page.goto('/#hall-of-claims');
  for (const [tab, row, kind] of [['Pravda', post, 'post'], ['Harmful posts', post, 'post'], ['Commenters', comment, 'comment'], ['Commenters', legacyComment, 'comment']] as const) {
    await page.getByRole('tab', {name: tab, exact: tab !== 'Pravda'}).click();
    const card = page.locator(`#ranked-item-${row.item.id}`);
    const harm = `${row.review.harm!.score}/100`;
    const risk = `${row.review.harm_composition!.factuality_risk}/60`;
    await expectCardRatings(card, harm, row === legacyComment ? 'Supported' : 'Disputed', risk);
    const original = card.getByRole('group', {name: `Original ${kind}`});
    await expect(original.locator('.original-text')).toBeVisible();
    expect(await original.locator('.original-text').textContent()).toBe(row.item.content_text);
    await expect(original.locator('blockquote, .rank-label')).toHaveCount(0);
    await expect(card.locator('.rank-reason')).toHaveCount(0);
    await expect(card.locator('.rank-comment-header').getByTestId('harm-meter')).toHaveCount(1);
    await expect(card.getByRole('button', {name: 'Review & sources', exact: true})).toBeVisible();
    await expect(card.locator('footer .original-text')).toHaveCount(0);
    await expect(card.locator('.bible-judgement')).toHaveCount(0);
    const pending = page.waitForEvent('download');
    await card.getByRole('button', {name: 'Share as image', exact: true}).click();
    const download = await pending;
    const extension = row === legacyComment ? 'png' : 'zip';
    expect(download.suggestedFilename()).toBe(`truthsorta-${row.item.id}.${extension}`);
    const path = info.outputPath(`ranked-${tab}-${row.item.id}.${extension}`);
    await download.saveAs(path);
    const bytes = await readFile(path);
    if (extension === 'zip') {
      expect(bytes.readUInt32LE(0)).toBe(0x04034b50);
      expect(bytes.includes(Buffer.from(`truthsorta-${row.item.id}-1.png`))).toBeTruthy();
      expect(bytes.includes(Buffer.from(`truthsorta-${row.item.id}-2.png`))).toBeTruthy();
    } else {
      expect(bytes.subarray(1, 4).toString()).toBe('PNG');
    }
    const rows = await page.evaluate(() => (window as RecordedWindow).receiptPaints.splice(0));
    const painted = rows.map(row => row.text).join(' ').replace(/\s+/g, ' ');
    expect(painted).toContain(`Original ${kind}`);
    expect(painted).toContain(`@${row.item.account.acct}`);
    expect(rows.filter(line => line.size === (row === legacyComment ? 38 : 34)).map(line => line.text).join('')).toBe(row.item.content_text.replaceAll('\n', ''));
    const score = `${harm} · ${row === legacyComment ? 'Low' : 'Moderate'}`;
    // The first page paints in vertical order, so verify the label's position beside the score.
    const label = rows.find(line => line.text === 'Harm')!;
    const value = rows.find(line => line.text === score)!;
    expect(label.x + label.width).toBeLessThan(value.x);
    expect(Math.abs(label.y - value.y)).toBeLessThan(value.size);
    const pages = painted.split(/\d+ \/ \d+/).map(part => part.trim()).filter(Boolean);
    const id = row.parent?.id || row.item.id;
    for (const part of pages) {
      if (kind === 'post' || row.parent) {
        expect(part).toContain(`truthsorta.com/#post-${id}${kind === 'comment' ? '/comment-' + row.item.id : ''}?review=overview`);
      }
      expect(part).toContain(`Hall of Claims · ${tab} · #${row.rank}`);
      expect(part).toMatch(/\bHarm\b/);
      expect(part).toContain(score);
      expect(part).toContain(`Factuality risk ${risk}`);
    }
    if (row.parent) expect(painted).toContain('In reply to @realDonaldTrump');
    else expect(painted).not.toContain('In reply to @realDonaldTrump');
  }
  expect(stats.batchCalls).toBe(0);
  expect(stats.reviews).toHaveLength(0);
});

test('CLAIM labels keep original wording separate from paraphrases and image interpretations', async ({page}, info) => {
  await mockAPI(page);
  const data = fixture();
  const row = data.untruthful_posts[0];
  row.item = {...row.item, content_text: 'I did not say Apollo 11 landed in 1970. NASA records a lunar landing in July 1969.'};
  row.review = review(row.item.content_text);
  row.review.fact_check!.claims = [
    {claim: 'Apollo 11 landed in 1970.', verdict: 'unverifiable', explanation: 'The passage denies this assertion; it does not endorse it.', source_urls: []},
    {claim: 'NASA documents the lunar landing in July 1969.', verdict: 'supported', explanation: 'The date aligns with NASA’s record.', source_urls: ['https://www.nasa.gov/mission/apollo-11/']},
  ];
  row.review.fact_check!.claim_research = [{claim_index: 0, status: 'inconclusive', query: 'Apollo record', sources_reviewed: 1}];
  const image = data.harmful_posts[1];
  image.item = {...image.item, content_text: ''};
  image.review = review('', 1, 'disputed');
  await openArchivedReview(page, row);
  const dialog = page.getByRole('dialog');
  const article = dialog.getByTestId('actual-truth');
  const appendix = dialog.locator('.review-appendix');
  await expect(article).toBeVisible();
  await expect(appendix).not.toHaveAttribute('open');
  await expect(article.getByText('Why this verdict', {exact: true})).toHaveCount(0);
  await page.screenshot({path: info.outputPath('concise-review.png')});
  const quotes = article.locator('.claim-quote');
  await expect(quotes.nth(0)).toHaveText('CLAIM: I did not say Apollo 11 landed in 1970.');
  await expect(quotes.nth(1)).toHaveText('CLAIM: NASA records a lunar landing in July 1969.');
  await expect(article.locator('blockquote:visible')).toHaveCount(2);
  await expect(article).toContainText(row.review.fact_check!.content_harm.findings[0].explanation, {useInnerText: true});
  const denial = article.locator('.claim').first();
  await expect(denial).toContainText('Insufficient public data', {useInnerText: true});
  await expect(denial.getByText('The passage denies this assertion; it does not endorse it.')).toBeVisible();
  await expect(article.locator('.claim').nth(1).getByText('The date aligns with NASA’s record.')).toBeVisible();
  await expect(dialog.getByRole('region', {name: 'Sources'}).getByRole('link', {name: 'Apollo 11 — NASA'})).toHaveAttribute('href', 'https://www.nasa.gov/mission/apollo-11/');
  await appendix.getByText('Review details', {exact: true}).press('Enter');
  await expect(appendix.locator('.reviewed-assertion').first()).toHaveText('Paraphrase. Apollo 11 landed in 1970.');
  expect(await quotes.nth(0).evaluate(el => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(14);
  await page.screenshot({path: info.outputPath('claim-clarity.png')});
  await page.getByRole('button', {name: 'Close review'}).click();
  await openArchivedReview(page, image);
  await expect(article.getByText('Image interpretation', {exact: true})).toBeVisible();
  await expect(dialog.locator('.claim-quote')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
});

test('unmatched assertions open one shared original without invented quotation or new processing', async ({page}) => {
  const stats = await mockAPI(page);
  const data = fixture();
  const row = data.untruthful_posts[0];
  row.item = {...row.item, content_text: 'A public speech with context. '.repeat(90) + 'The final original sentence.'};
  row.review = review(row.item.content_text);
  row.review.fact_check!.claims[0].claim = 'A paraphrase with no matching passage.';
  await openArchivedReview(page, row);
  const dialog = page.getByRole('dialog');
  const claim = dialog.getByTestId('actual-truth').locator('.unmatched-claim');
  await expect(claim.getByText('Paraphrase', {exact: true})).toBeVisible();
  await expect(claim.getByText('A paraphrase with no matching passage.', {exact: true})).toBeVisible();
  await expect(dialog.locator('.claim-quote')).toHaveCount(0);
  await expect(dialog.locator('.original-item')).not.toHaveAttribute('open');
  await dialog.getByText('Review details', {exact: true}).press('Enter');
  await dialog.locator('.original-item > summary').press('Enter');
  await expect(dialog.locator('.original-item')).toHaveAttribute('open');
  await expect(dialog.locator('.original-item > summary')).toBeFocused();
  await expect(dialog.locator('.original-item .original-text')).toHaveText(row.item.content_text);
  await expect(dialog.locator('.original-item .original-text')).toHaveCount(1);
  expect(stats.feedCalls).toBe(0); expect(stats.commentCalls).toBe(0); expect(stats.reviews).toHaveLength(0); expect(stats.batchCalls).toBe(0);
  const dimensions = await dialog.locator('.dialog-body').evaluate(el => ({width: el.clientWidth, scroll: el.scrollWidth}));
  expect(dimensions.scroll).toBeLessThanOrEqual(dimensions.width);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
});

test('saved claims 6 and 7 show short distinct quotes and expandable context', async ({page}, info) => {
  const stats = await mockAPI(page);
  const data = fixture();
  const row = data.untruthful_posts[0];
  row.item = {...row.item, id: saved.item_id, content_text: saved.text};
  row.review = review(saved.text);
  row.review.fact_check!.claims = saved.claims.map(claim => ({claim, verdict: 'unverifiable', explanation: 'Saved review for passage-alignment regression; no new verification.', source_urls: []}));
  row.review.fact_check!.claim_research = saved.claims.map((_, claim_index) => ({claim_index, status: 'inconclusive', query: 'Public records', sources_reviewed: 1}));
  await openArchivedReview(page, row);
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('.article-verdict')).toHaveAccessibleName(/7 insufficient public data/i);
  const sixth = dialog.locator('.claim').nth(5);
  const seventh = dialog.locator('.claim').nth(6);
  await expect(sixth).toBeHidden();
  await expect(seventh).toBeHidden();
  await dialog.getByText(`${saved.claims.length - 2} more claims`, {exact: true}).press('Enter');
  await expect(sixth.locator('.claim-quote')).toHaveText('CLAIM: ' + saved.expected_passages['6']);
  await expect(seventh.locator('.claim-quote')).toHaveText('CLAIM: ' + saved.expected_passages['7']);
  await expect(sixth.locator('.long-claim')).toHaveCount(0);
  await expect(seventh.locator('.long-claim')).toHaveCount(0);
  await expect(dialog.getByTestId('actual-truth').getByText('Saved review for passage-alignment regression; no new verification.')).toHaveCount(1);
  const context = seventh.locator('.claim-context');
  await expect(context).not.toHaveAttribute('open');
  await expect(context.locator('blockquote')).not.toBeVisible();
  await seventh.scrollIntoViewIfNeeded();
  await page.screenshot({path: info.outputPath('aligned-claim-seven.png')});
  if (info.project.name === 'mobile') await context.locator('summary').tap(); else {
    await context.locator('summary').focus();
    await page.keyboard.press('Enter');
  }
  await expect(context.locator('blockquote')).toHaveText(saved.expected_passages['6']);
  await expect(context.locator('blockquote')).toBeVisible();
  await expect(dialog.locator('.original-item')).not.toHaveAttribute('open');
  expect(stats.feedCalls).toBe(0); expect(stats.commentCalls).toBe(0); expect(stats.reviews).toHaveLength(0); expect(stats.batchCalls).toBe(0);
  expect(await dialog.locator('.dialog-body').evaluate(el => el.scrollWidth <= el.clientWidth)).toBeTruthy();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
});


test('compact ranked comment has one cited judgement and opens its grounded targets, claim counts and teaching in Review', async ({page}, info) => {
  const stats = await mockAPI(page);
  const data = fixture();
  const item = data.commenters[0];
  const original = 'The post links undocumented immigrants with several public benefits.';
  const closing = 'This is the final sentence of the original comment.';
  item.item.content_text = 'Opening context. '.repeat(17) + original + ' ' + closing;
  const fact = item.review.fact_check!;
  Object.assign(fact, {verdict: 'disputed', sources_checked: true, verification_method: 'web_sources',
    sources: [{title: 'County benefits report', url: 'https://sources.example/benefits'}]});
  Object.assign(item.review.harm!, {score: 100, level: 'critical', ordinal: 4});
  Object.assign(item.review.content_harm!, {score: 55, level: 'high', ordinal: 3});
  Object.assign(item.review.harm_composition!, {
    content_score: 55, factuality_risk: 50, factuality_adjustment: 45,
    combined_score: 100, severity_ceiling: 100, ceiling_applied: true,
    explanation: 'The components total 105 before the 100-point limit.',
  });
  item.factuality_points = 50;
  item.disputed_claims = 5;
  item.unverified_claims = 1;
  fact.claims = Array.from({length: 5}, (_, index) => ({
    claim: `Reviewed public benefit assertion ${index + 1}.`, verdict: 'disputed',
    explanation: 'The cited record disputes the assertion.', source_urls: ['https://sources.example/benefits'],
  }));
  const template = fact.content_harm.findings[0];
  fact.content_harm.findings = [
    {...template, excerpt: original, status: 'identified', evidence_from: 'text', category: 'scapegoating',
      target: 'undocumented immigrants', claim_indices: [0, 1, 2, 3, 4]},
    {...template, excerpt: original, status: 'identified', evidence_from: 'text', category: 'hate_slur', target: 'Muslims'},
    {...template, excerpt: original, status: 'possible', evidence_from: 'text', category: 'dog_whistle', target: 'Speculation only'},
  ];
  const observation = (reference: string, application: string, trace = ''): ChristianObservation => ({
    trait: 'compassion', direction: 'clashes', behavior: reference, source: trace ? 'reviewed_claim' : 'text',
    excerpt: trace || original, application, scripture: {reference, teaching: 'Fixture teaching.', url: 'https://example.org/scripture'},
  });
  item.review.christlike = {verdict: 'in_tension', rubric_version: 'christian-alignment-v3', signals: [
    observation('Matthew 25:35–40', 'The comment calls for expulsion of undocumented immigrants.'),
    observation('James 3:9–10', 'The review identifies contempt directed at Muslims.'),
    ...fact.claims.map(claim => observation('Ephesians 4:25', claim.explanation, claim.claim)),
  ]};
  fact.claims.push({claim: 'Benefit enrollment doubled in one county.', verdict: 'unverifiable',
    explanation: 'The enrollment reports omit that county.', source_urls: []});
  fact.claim_research = [{claim_index: 5, status: 'inconclusive', query: 'County enrollment reports', sources_reviewed: 2}];
  await page.route('**/api/rankings', route => route.fulfill({json: data}));
  await page.goto('/#hall-of-claims');
  await page.getByRole('tab', {name: 'Commenters', exact: true}).click();
  const card = page.locator('#ranked-item-800');
  await expectCardRatings(card, '100/100', 'Disputed', '50/60');
  await expect(card.locator('.rank-comment-copy .original-text')).toHaveText(item.item.content_text);
  await expect(card.locator('.rank-comment-copy .rank-label, blockquote')).toHaveCount(0);
  await expect(card.locator('.rank-comment-copy .annotation-key')).toHaveCount(0);
  const notes = card.locator('footer.rank-comment-review');
  await expect(notes).toHaveAttribute('aria-label', 'TruthSorta review notes');
  await expect(notes.locator('.original-text')).toHaveCount(0);
  await expect(notes.getByTestId('ranked-teaching')).toHaveCount(1);
  await expect(card.locator('.rank-comment-header .ranked-author')).toContainText('@fixture_reader');
  await expect(card.locator('.rank-comment-header').getByTestId('harm-meter')).toHaveCount(1);
  await expect(card.getByTestId('harm-meter')).toContainText('Critical harm');
  await expect(card.getByRole('button', {name: 'Explain partial review'})).toBeVisible();
  await expect(card.getByTestId('harm-meter')).toHaveClass(/\brank-level-critical\b/);
  const dark = await page.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches);
  await expect(card.getByTestId('harm-meter')).toHaveCSS('color', dark ? 'rgb(255, 161, 101)' : 'rgb(162, 61, 0)');
  await expect(card).not.toContainText(/5 disputed|insufficient public data|Speculation only|Muslims/);
  await expectCardTeaching(card, 'I was a stranger and you took me in.', 'Matthew 25:35',
    'https://ebible.org/eng-web/MAT25.htm#V35', 'Hell');
  await expect(card).not.toContainText('The comment calls for expulsion of undocumented immigrants.');
  await expect(card.getByText(closing, {exact: false})).toBeVisible();
  const compact = await card.boundingBox();
  expect(compact!.height / compact!.width).toBeLessThan(2);
  await card.screenshot({path: info.outputPath('compact-ranked-node.png'), style: '.feed-header, .bottom-nav { visibility: hidden !important; }'});
  const judgement = card.getByRole('button', {name: /Biblical judgement: HELL/});
  await judgement.getByText('HELL', {exact: true}).click();
  const dialog = page.getByRole('dialog');
  await expect(page).toHaveURL(/#post-501\/comment-800\?review=judgement$/);
  await expect(dialog.locator('.christian-alignment[open] .christian-scripture strong').first()).toBeInViewport();
  await expect(dialog.getByText('The comment calls for expulsion of undocumented immigrants.', {exact: true})).toBeVisible();
  await page.goBack();
  await expect(judgement).toBeFocused();
  await card.getByRole('button', {name: 'Review & sources'}).click();
  await expect(dialog.locator('.review-appendix')).toHaveJSProperty('open', false);
  await dialog.getByText('Review details', {exact: true}).click();
  const targets = dialog.getByRole('region', {name: 'Targets', exact: true});
  await expect(targets).toContainText('undocumented immigrants');
  await expect(targets).toContainText('Muslims');
  await expect(targets).not.toContainText('Speculation only');
  const tally = dialog.getByRole('group', {name: 'Claim verdict summary'});
  await expect(tally).toContainText('5 disputed');
  await expect(tally).toContainText('1 insufficient public data');
  await dialog.getByText('Score calculation', {exact: true}).click();
  await expect(dialog.locator('.score-formula')).toHaveAttribute('aria-label', 'Content 55 (High), plus factuality 45, equals combined harm 100 (Critical)');
  await expect(dialog.locator('.score-formula')).toContainText('45Risk applied');
  await expect(dialog.getByText('The components total 105 before the 100-point limit.')).toBeVisible();
  const full = dialog.getByTestId('christian-alignment');
  await full.locator('summary').click();
  await expect(full.getByText('The comment calls for expulsion of undocumented immigrants.', {exact: true})).toBeVisible();
  const ephesians = dialog.getByRole('region', {name: 'Sources'}).getByRole('link', {name: 'Ephesians 4:25'});
  await expect(ephesians).toHaveCount(1);
  const applications = full.locator('.christian-observations > li').filter({has: page.getByText('Ephesians 4:25', {exact: true})}).locator('.christian-examples > li');
  const disputed = fact.claims.filter(claim => claim.verdict === 'disputed');
  await expect(applications).toHaveCount(disputed.length);
  for (const [index, claim] of disputed.entries()) {
    await expect(applications.nth(index)).toContainText(claim.claim);
    await expect(applications.nth(index)).toContainText(claim.explanation);
  }
  expect(stats.reviews).toHaveLength(0);
  expect(stats.batchCalls).toBe(0);
});

test('the image-only ranked comment keeps reviewer descriptions and grounded targets in Review', async ({page}) => {
  await mockAPI(page);
  const data = fixture();
  const row = data.commenters[0];
  row.item = {...row.item, content_text: '', media_attachments: posts[1].media_attachments};
  row.review = review('', 1, 'opinion');
  const image = row.review.fact_check!.content_harm.findings[0];
  Object.assign(image, {evidence_from: 'image', category: 'dehumanization',
    excerpt: 'The caricature and captions demean Black women.', target: 'Black women'});
  await page.route('**/api/rankings', route => route.fulfill({json: data}));
  await page.goto('/#hall-of-claims');
  await page.getByRole('tab', {name: 'Commenters', exact: true}).click();
  const card = page.getByTestId('ranked-card');
  await expect(card.getByRole('link', {name: '@fixture_reader'})).toBeVisible();
  await expect(card).not.toContainText('Image evidence · reviewer description');
  await expect(card).not.toContainText(image.excerpt);
  await expect(card).not.toContainText('Black women');
  await expect(card.getByRole('group', {name: 'Original comment'})).toHaveCount(0);
  await expect(card.getByRole('link', {name: 'Open full-size image'})).toHaveAttribute('href', posts[1].media_attachments[0].url);
  await card.getByRole('button', {name: 'Review & sources'}).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByText('Review details', {exact: true}).click();
  await expect(dialog.getByRole('region', {name: 'Targets', exact: true})).toContainText('Black women');
  const attachments = dialog.getByRole('region', {name: 'Attachments', exact: true});
  await expect(attachments).toContainText(image.excerpt);
  await expect(attachments.getByRole('link', {name: 'Open full-size image'})).toHaveAttribute('href', posts[1].media_attachments[0].url);
});

test('Pravda includes scored unsupported claims, and About explains the presidential editorial standard', async ({page}) => {
  await mockAPI(page);
  const data = fixture();
  const row = data.untruthful_posts[0];
  const text = row.item.content_text;
  row.review = review(text, 0, 'unverifiable');
  row.review.fact_check!.sources = [];
  row.review.fact_check!.claims[0].source_urls = [];
  row.review.has_scored_evidence = true;
  row.review.harm!.score = 27;
  Object.assign(row.review.harm_composition!, {basis: 'unverifiable', claim_indices: [0], factuality_risk: 15,
    factuality_adjustment: 15, combined_score: 27, contributions: [{claim_index: 0, verdict: 'unverifiable', base_points: 15, weight: 1, weighted_points: 15}]});
  Object.assign(row, {factuality_points: 15, disputed_claims: 0, unverified_claims: 1});
  const pending = structuredClone(row.review);
  pending.fact_check!.claim_research = [];
  data.untruthful_posts.push(
    {...row, rank: 2, item: {...row.item, id: '502'}, review: review(text, 0, 'unverifiable'), factuality_points: 0},
    {...row, rank: 3, item: {...row.item, id: '503'}, review: pending});
  await page.route('**/api/rankings', route => route.fulfill({json: data}));
  await page.goto('/#hall-of-claims');
  const card = page.getByTestId('ranked-card');
  await expect(card).toHaveCount(1);
  await expect(card).toHaveAttribute('id', 'ranked-item-501');
  await expect(card).toContainText('15/60');
  await page.getByLabel('Method and coverage').click();
  await expect(page.getByText(data.methodology.untruthful, {exact: false})).toBeVisible();
  await page.getByRole('button', {name: 'About the scores', exact: true}).click();
  const about = page.getByRole('dialog', {name: 'About the scores'});
  await about.getByText('Score calculation', {exact: true}).press('Enter');
  await expect(about).toContainText('Unsupported factual claims carry 5–30 points. They start at 5, or 10 after an inconclusive source check.');
  await expect(about).toContainText('TruthSorta labels a president’s own factual assertion “Lie” when a completed source check finds no support.');
  await expect(about).toContainText('The claim starts at 20 points.');
  await expect(about).toContainText('what the speaker knew or intended requires separate evidence');
});

test('Pravda shows Sorta true for a sourced mixed claim with no disputes and preserves its detailed finding', async ({page}) => {
  await mockAPI(page);
  const data = fixture();
  const row = data.untruthful_posts[0];
  row.review = review(row.item.content_text, 0, 'mixed');
  row.review.fact_check!.claims[0].verdict = 'mixed';
  row.disputed_claims = 0;
  row.mixed_claims = 1;
  row.factuality_points = 14;
  Object.assign(row.review.harm_composition!, {content_score: 18, factuality_adjustment: 14, factuality_risk: 14});
  await page.route('**/api/rankings', route => route.fulfill({json: data}));
  await page.goto('/#hall-of-claims');
  await expect(page.getByRole('tab', {name: 'Pravda', exact: true})).toHaveAttribute('aria-selected', 'true');
  const card = page.getByTestId('ranked-card');
  await expectCardRatings(card, '32/100', 'Sorta true', '14/60');
  const factuality = card.getByRole('button', {name: /^Factuality: Sorta true\./});
  await factuality.press('Enter');
  await expect(page.getByRole('dialog').getByRole('button', {name: 'Close review'})).toBeFocused();
  await page.getByRole('dialog').getByText('Review details', {exact: true}).click();
  await expect(page.getByRole('dialog').getByRole('region', {name: 'Why it ranked'})).toContainText('14/60 factuality risk');
  await expect(page.getByRole('dialog').getByTestId('actual-truth').locator('.article-verdict')).toHaveText('Mixed evidence');
  await page.keyboard.press('Escape');
  await expect(factuality).toBeFocused();
});

test('a disputed claim overrides a mixed saved summary in Pravda, its review and the archived post', async ({page}) => {
  const stats = await mockAPI(page);
  const rankings = fixture();
  const row = rankings.untruthful_posts[0];
  const fact = row.review.fact_check!;
  fact.verdict = 'mixed';
  fact.claims.push({...fact.claims[0], verdict: 'supported', claim: 'Apollo 11 reached the Moon.'},
    {...fact.claims[0], verdict: 'mixed', claim: 'The post gives two dates for the landing.'});
  row.mixed_claims = 1;
  await page.route('**/api/rankings', route => route.fulfill({json: rankings}));
  await page.route(`**/api/editorial/posts/${row.item.id}`, route => route.fulfill({json: {item: row.item, review: row.review}}));
  await page.goto('/#hall-of-claims');
  const card = page.getByTestId('ranked-card');
  const rating = card.getByRole('button', {name: /^Factuality: Disputed\./});
  await expect(rating.locator('.rank-factuality-risk')).toHaveText('30/60');
  await rating.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('button', {name: 'Close review'})).toBeFocused();
  const claims = dialog.locator('#review-facts');
  await expect(claims.locator('.claim-verdict:visible')).toHaveText(['Disputed', 'Mixed evidence']);
  await claims.getByText('1 more claim', {exact: true}).press('Enter');
  for (const [index, verdict] of ['Disputed', 'Supported', 'Mixed evidence'].entries()) {
    await expect(claims.getByRole('article', {name: `Claim ${index + 1}`, exact: true}).locator('.claim-verdict')).toHaveText(verdict);
  }
  await dialog.getByText('Review details', {exact: true}).click();
  await expect(dialog.getByRole('region', {name: 'Why it ranked'})).toContainText('30/60 factuality risk');
  await dialog.getByRole('button', {name: 'Close review'}).click();
  await card.getByRole('link', {name: /Open post from/}).click();
  await expectCardRatings(page.getByTestId('post-card'), '42/100', 'Disputed', '30/60');
  expect(stats.reviews).toHaveLength(0);
  expect(stats.batchCalls).toBe(0);
});

test('harm-ranked comment shows the complete original and highlights the harmful wording', async ({page}) => {
  await mockAPI(page);
  const rankings = fixture();
  const row = rankings.commenters[0];
  const opening = 'https://example.org/story?campaign=fixture\nThe introduction discusses an election.';
  const strongest = 'They should be attacked.';
  const ending = 'This is the final line of the comment.';
  const text = [opening, 'Background context. '.repeat(46).trim(), strongest, ending].join('\n');
  row.item = {...row.item, content_text: text};
  row.review = review(text);
  const findings = row.review.fact_check!.content_harm.findings;
  const template = findings[0];
  findings[0] = {...template, excerpt: 'The introduction discusses an election.', category: 'extreme_hostility', claim_indices: [0]};
  findings.push({...template, excerpt: strongest, category: 'incitement', claim_indices: []});
  Object.assign(row.review.content_harm!, {score: 82, level: 'critical', ordinal: 4});
  row.review.christlike = {verdict: 'in_tension', rubric_version: 'christian-alignment-v5', signals: [
    {trait: 'truthful_speech', direction: 'clashes', behavior: 'Disputed public claim', source: 'reviewed_claim',
      excerpt: 'An election assertion.', application: 'The claim misstates the record.',
      scripture: {reference: 'Ephesians 4:25', teaching: 'Speak truthfully.', url: 'https://example.org/ephesians'}},
    {trait: 'mercy', direction: 'clashes', behavior: 'Promoting violence or intimidation', source: 'text',
      excerpt: strongest, application: 'The comment calls for an attack.',
      scripture: {reference: 'Luke 6:27–28, 36–37', teaching: 'Love your enemies.', url: 'https://example.org/luke'}},
  ]};
  await page.route('**/api/rankings', route => route.fulfill({json: rankings}));
  await page.goto('/#hall-of-claims');
  await page.getByRole('tab', {name: 'Commenters', exact: true}).click();

  const card = page.getByTestId('ranked-card');
  const evidence = card.locator('.rank-comment-copy');
  await expect(evidence.locator('.original-text')).toHaveText(text);
  await expect(evidence.getByTestId('passage-highlight').filter({hasText: strongest})).toBeVisible();
  await expect(evidence.getByRole('link')).toHaveAttribute('href', 'https://example.org/story?campaign=fixture');
  const teaching = card.getByTestId('ranked-teaching');
  await expectCardJudgement(card, 'HELL');
  await expect(teaching.locator('q')).toHaveText('love your enemies, do good to those who hate you');
  await expect(teaching.getByRole('link', {name: 'Luke 6:27'}))
    .toHaveAttribute('href', 'https://ebible.org/eng-web/LUK06.htm#V27');
  await expect(evidence.getByRole('button', {name: 'Read more', exact: true})).toHaveCount(0);
  await evidence.getByTestId('passage-highlight').filter({hasText: strongest}).getByRole('button').press('Enter');
  const passage = page.getByRole('dialog', {name: 'Review & sources'});
  await expect(passage.locator('.selected-passage > span')).toHaveText(strongest);
  await expect(passage.locator('.selected-passage')).toHaveAccessibleName(/@fixture_reader/);
});

test('the first ranked comment stays complete and interactive at 320px', async ({page}) => {
  await mockAPI(page);
  const rankings = fixture();
  Object.assign(rankings.coverage, {posts_observed: 304, posts_reviewed: 283, comments_observed: 18260, comments_reviewed: 12840});
  const row = rankings.commenters[0];
  const finding = 'They should be attacked for no other reason than how they voted, ' +
    'and that applies to all their neighbors regardless of how long they have lived there, '.repeat(9) +
    'including people who have never taken part in politics.';
  const original = 'This is a different sentence.\n' + finding;
  row.item = {...row.item, content_text: original, account: {...row.item.account, display_name: '🇺🇸Fixture Reader', avatar: ''}};
  row.review = review(original);
  Object.assign(row.review.fact_check!.content_harm.findings[0], {excerpt: finding, category: 'incitement'});
  await page.route('**/api/rankings', route => route.fulfill({json: rankings}));
  await page.setViewportSize({width: 320, height: 740});
  await page.goto('/#top20');
  await page.getByRole('tab', {name: 'Commenters', exact: true}).click();
  const coverage = page.getByLabel('Review coverage');
  await expect(coverage).not.toBeVisible();
  await expect(page.getByText('1 qualifying account', {exact: true})).toBeVisible();
  await page.getByLabel('Method and coverage', {exact: true}).click();
  await expect(coverage).toBeVisible();
  await expect(coverage).toContainText('12,840 of 18,260 observed');
  expect(await coverage.locator('dd').evaluateAll(values => values.every(value => value.scrollWidth <= value.clientWidth))).toBeTruthy();
  const card = page.getByTestId('ranked-card');
  await expect(card.locator('.avatar')).toHaveText('FR');
  await expect(card.locator('.rank-comment-copy .rank-label, blockquote')).toHaveCount(0);
  await expect(card.locator('.rank-comment-copy .original-text')).toHaveText(original);
  const highlight = card.locator('.rank-comment-copy').getByTestId('passage-highlight');
  await expect(highlight).toHaveText(finding);
  await expect(card.getByRole('button', {name: 'Read more', exact: true})).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
  const body = card.locator('.rank-comment-copy .post-copy');
  expect(await body.evaluate(el => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(16);
  for (const name of ['Review & sources', 'Share as image', 'More actions']) {
    const action = card.getByRole('button', {name, exact: true});
    await expect(action).toBeVisible();
    expect((await action.boundingBox())!.height, name).toBeGreaterThanOrEqual(44);
  }
  await highlight.click();
  await expect(page.getByRole('dialog', {name: 'Review & sources'}).locator('blockquote')).toHaveText(finding);
  await page.getByRole('button', {name: 'Close review'}).click();
  await card.getByRole('button', {name: 'Review & sources'}).click();
  await page.getByRole('dialog').getByText('Review details', {exact: true}).click();
  const originalReview = page.getByRole('dialog').locator('.original-item');
  await originalReview.locator(':scope > summary').click();
  await expect(originalReview.locator('.annotation-key')).toBeVisible();
  await page.getByRole('dialog').getByRole('button', {name: 'Close review'}).click();
  await page.addStyleTag({content: ':root { font-size: 200%; }'});
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
  expect(await card.locator('.ranked-author').evaluate(author => author.scrollWidth <= author.clientWidth)).toBeTruthy();
});
