import { readFile } from 'node:fs/promises';
import { test, expect } from '@playwright/test';
import { mockAPI, posts, review } from './fixtures';
import type { EditorialSnapshot, RankingEntry } from '../src/types';

const old = {...posts[0], id: '418', created_at: '2026-11-19T12:00:00Z'};
const editorial: EditorialSnapshot = {
  callbacks: {'501': {post_id: old.id, posted_at: old.created_at, relation: 'opposing_verdicts'}},
  weeks: [
    {starts_on: '2026-11-23', observed: 10, reviewed: 3, average_harm: 61.2,
      themes: [{label: 'Elections', count: 2}], uppercase_words: [{label: 'GREAT', count: 7}]},
    {starts_on: '2026-11-16', observed: 4, reviewed: 0, average_harm: null, themes: [], uppercase_words: []},
  ],
};

test('Home consolidates pending work and puts desktop notes beside the post', async ({page}, info) => {
  await mockAPI(page, {savedFirstOnly: true, delay: 4000});
  await page.route('**/api/editorial', route => route.fulfill({json: editorial}));
  await page.goto('/');
  await expect(page.getByText('1 in review', {exact: true})).toBeVisible();
  await expect(page.getByTestId('post-card')).toHaveCount(1);
  await expect(page.getByRole('button', {name: 'Refresh feed', exact: true})).toHaveCount(1);
  await expect(page.getByRole('textbox', {name: 'Search loaded posts', exact: true})).toHaveCount(1);
  const card = page.getByTestId('post-card').first();
  const body = (await card.locator('.post-body').boundingBox())!;
  const notes = (await card.locator('.post-notes').boundingBox())!;
  expect(notes.width).toBeGreaterThan(0);
  if (info.project.name === 'desktop') {
    expect(notes.x).toBeGreaterThan(body.x + body.width);
    expect(Math.abs(notes.y - body.y)).toBeLessThan(4);
  } else {
    expect(notes.y).toBeGreaterThanOrEqual(body.y + body.height);
  }
  await page.screenshot({path: info.outputPath('margins.png')});
});

test('quick filters, media-only badge, score reveal and share image work together', async ({page}, info) => {
  const major = review(posts[0].content_text, 0, 'disputed');
  Object.assign(major.harm!, {score: 68, level: 'high'});
  major.christlike = {verdict: 'in_tension', rubric_version: 'fixture', signals: [{
    trait: 'truthful_speech', behavior: 'Disputed assertion', direction: 'clashes', source: 'reviewed_claim',
    excerpt: 'Apollo 11 landed in 1970.',
    scripture: {reference: 'Ephesians 4:25', url: 'https://bible.usccb.org/bible/ephesians/4', teaching: 'Paul calls for truthful speech.'},
    application: 'Use the date documented by NASA when discussing the Apollo 11 mission.',
  }]};

  const media = review('', 1, 'opinion');
  Object.assign(media.harm!, {score: 0, level: 'none'});
  media.fact_check!.fact_check_status = 'no_verifiable_claim';
  media.fact_check!.content_harm.findings = [];
  await mockAPI(page, {savedReads: true, savedReviews: {'501': major, '500': media}});
  await page.route('**/api/feed?limit=10', route => route.fulfill({json: {posts: [posts[0], {...posts[1], content_text: ''}], next_cursor: null}}));
  await page.route('**/api/editorial', route => route.fulfill({json: editorial}));
  await page.addInitScript(() => Object.defineProperty(navigator, 'canShare', {value: () => false}));
  await page.goto('/');
  const cards = page.getByTestId('post-card');
  await expect(page.getByRole('button', {name: 'Has Claims', exact: true})).toHaveAttribute('aria-pressed', 'true');
  await expect(cards).toHaveCount(1);
  await expect(page.locator('#post-500')).toHaveCount(0);
  await page.getByRole('button', {name: 'Reviewed', exact: true}).click();
  await expect(cards).toHaveCount(2);
  const empty = page.locator('#post-500').getByRole('complementary', {name: 'Post annotations'});
  await expect(empty.getByTestId('harm-meter')).toContainText('No claims in saved review');
  await expect(empty.getByTestId('christian-alignment')).toHaveCount(0);
  await expect(empty.getByText('In brief', {exact: true})).toHaveCount(0);
  await page.getByRole('button', {name: 'Has Claims', exact: true}).click();
  await expect(cards).toHaveCount(1);
  await page.getByRole('button', {name: 'High Harm', exact: true}).click();
  await expect(cards.getByTestId('harm-meter')).toContainText('68/100');
  await page.getByRole('button', {name: 'Guess the Score', exact: true}).click();
  await expect(cards.getByTestId('harm-meter')).toHaveCount(0);
  await expect(cards.getByTestId('passage-highlight')).toHaveCount(0);
  await expect(cards.getByText('In brief', {exact: true})).toHaveCount(0);
  await cards.getByRole('spinbutton', {name: 'Guess the harm score'}).fill('67');
  await cards.getByRole('button', {name: 'Check guess'}).click();
  await expect(cards.getByText('Your guess 67 · Saved score 68 · 1 point off')).toBeVisible();
  const pendingDownload = page.waitForEvent('download');
  await cards.getByRole('button', {name: 'Share as image'}).click();
  const download = await pendingDownload;
  expect(download.suggestedFilename()).toBe('truthsorta-501.png');
  await download.saveAs(info.outputPath('receipt.png'));
  const png = await readFile(info.outputPath('receipt.png'));
  expect(png.subarray(1, 4).toString()).toBe('PNG');
  expect(png.readUInt32BE(16)).toBe(880);
  expect(png.readUInt32BE(20)).toBeGreaterThan(500);
});

test('archive callbacks, weekly patterns and Hall tags use saved data', async ({page}) => {
  const stats = await mockAPI(page, {savedReads: true});
  const row = (index: number): RankingEntry => ({
    rank: index + 1, item: posts[index], parent: null, review: review(posts[index].content_text),
    factuality_points: 5, disputed_claims: 1, mixed_claims: 0, unverified_claims: 0, harmful_comments: 0, avatar_available: false,
  });
  await page.route('**/api/editorial', route => route.fulfill({json: editorial}));
  await page.route('**/api/editorial/posts/418', route => route.fulfill({json: {item: old, review: review(old.content_text)}}));
  await page.route('**/api/rankings', route => route.fulfill({json: {
    untruthful_posts: [row(0), row(1)], harmful_posts: [], commenters: [],
    coverage: {posts_reviewed: 2, posts_observed: 2, comments_observed: 0, comments_reviewed: 0, excluded_reviews: 0, harmful_commenters: 0},
    generated_at: '2026-11-26T12:00:00Z', scope: 'Saved reviews', methodology: {untruthful: '', harmful: '', commenters: ''},
  }}));
  await page.goto('/');
  await page.getByRole('link', {name: /Previously on TruthSorta.*Opposite cited verdicts/}).click();
  await expect(page.getByRole('heading', {name: 'From the archive'})).toBeVisible();
  await expect(page.locator('#post-418').getByTestId('harm-meter')).toContainText('12/100');
  expect(stats.feedCalls).toBe(1);
  expect(stats.ids).not.toContain('418');
  await page.getByRole('button', {name: 'Weekly recap', exact: true}).filter({visible: true}).click();
  await expect(page.getByText('61.2')).toBeVisible();
  await expect(page.getByText('0 of 4 reviewed')).toBeVisible();
  await page.getByText('Recurring themes and uppercase words').click();
  await expect(page.getByText('GREAT', {exact: false})).toBeVisible();
  await page.getByRole('button', {name: 'Hall of Claims', exact: true}).filter({visible: true}).click();
  await expect(page.getByTestId('ranked-card')).toHaveCount(2);
  await page.getByRole('button', {name: 'Repeat Claim', exact: true}).click();
  await expect(page.getByTestId('ranked-card')).toHaveCount(1);
  await expect(page.getByTestId('ranked-card').getByLabel('Rank 1')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
});

test('claim-free recent page opens older saved claims and independent high-harm results', async ({page}) => {
  const noClaim = review('', 1, 'opinion');
  noClaim.fact_check!.fact_check_status = 'no_verifiable_claim';
  const latestMedia = {...posts[1], content_text: ''};
  const olderClaim = {...old, id: '418'};
  const earlierClaim = {...old, id: '417'};
  const serious = {...old, id: '401'};
  const high = review(serious.content_text, 0, 'disputed');
  Object.assign(high.harm!, {score: 61, level: 'high'});

  const stats = await mockAPI(page, {savedReads: true, savedReviews: {'500': noClaim}});
  await page.route('**/api/feed?limit=10', route => route.fulfill({json: {
    posts: [latestMedia], next_cursor: null,
  }}));
  await page.route('**/api/editorial/feed?*', route => {
    const search = new URL(route.request().url()).searchParams;
    const filter = search.get('filter');
    const cursor = search.get('max_id');
    if (filter === 'high_harm') return route.fulfill({json: {items: [{item: serious, review: high}], next_cursor: null}});
    const item = cursor ? earlierClaim : olderClaim;
    return route.fulfill({json: {items: [{item, review: review(item.content_text)}], next_cursor: cursor ? null : olderClaim.id}});
  });

  await page.goto('/');
  await expect(page.getByRole('button', {name: 'Has Claims', exact: true})).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#post-418')).toBeVisible();
  await expect(page.locator('#post-500')).toHaveCount(0);
  await page.getByRole('button', {name: 'Load more posts'}).click();
  await expect(page.locator('#post-417')).toBeVisible();
  await expect(page.getByTestId('post-card')).toHaveCount(2);
  await page.getByRole('button', {name: 'High Harm', exact: true}).click();
  await expect(page.locator('#post-401').getByTestId('harm-meter')).toContainText('61/100');
  await expect(page.getByTestId('post-card')).toHaveCount(1);
  await page.getByRole('button', {name: 'Reviewed', exact: true}).click();
  await expect(page.locator('#post-500')).toBeVisible();
  await expect(page.getByTestId('post-card')).toHaveCount(1);
  expect(stats.reviews).toHaveLength(0);
});
