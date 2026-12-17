import { expect, test } from '@playwright/test';
import type { ArchiveStats, EditorialSnapshot, RecapWeek } from '../src/types';
import { mockAPI } from './fixtures';

const empty: ArchiveStats = {
  observed_posts: 0, reviewed_posts: 0, scored_posts: 0, average_harm: null, median_harm: null,
  high_harm_posts: 0, harm_levels: {none: 0, low: 0, medium: 0, high: 0, critical: 0},
  posts_with_claims: 0, posts_with_disputed_claims: 0, posts_with_unsupported_claims: 0,
  posts_with_flagged_claims: 0, claim_verdicts: {supported: 0, mixed: 0, disputed: 0, unverifiable: 0},
  oldest_post: null, newest_post: null,
};

function week(starts_on: string, stats: ArchiveStats = empty): RecapWeek {
  return {
    starts_on, stats, observed: stats.observed_posts, reviewed: stats.reviewed_posts,
    scored: stats.scored_posts, average_harm: stats.average_harm ?? null, themes: [], uppercase_words: [],
  };
}

const previous: ArchiveStats = {
  observed_posts: 8, reviewed_posts: 8, scored_posts: 4, average_harm: 40, median_harm: 35,
  high_harm_posts: 2, harm_levels: {none: 1, low: 1, medium: 0, high: 1, critical: 1},
  posts_with_claims: 4, posts_with_disputed_claims: 1, posts_with_unsupported_claims: 0,
  posts_with_flagged_claims: 1, claim_verdicts: {supported: 3, mixed: 0, disputed: 1, unverifiable: 0},
  oldest_post: '2026-11-09T12:00:00Z', newest_post: '2026-11-15T18:00:00Z',
};
const disputedClaim = 'The tax bill passed unanimously.';
const selected: ArchiveStats = {
  ...previous, reviewed_posts: 6, posts_with_disputed_claims: 3, posts_with_unsupported_claims: 1,
  posts_with_flagged_claims: 4, claim_verdicts: {supported: 1, mixed: 1, disputed: 5, unverifiable: 1},
  oldest_post: '2026-11-16T12:00:00Z', newest_post: '2026-11-22T18:00:00Z',
  samples: {disputed: ['811'], high_harm: ['811']},
  claim_examples: {disputed: {'811': {claim: disputedClaim, claim_index: 1, points: null}}},
};
const tax = {label: 'tax', count: 14, post_count: 2, example_ids: ['811']};
const vote = {label: 'vote', count: 6, post_count: 5, example_ids: ['811']};
const snapshot: EditorialSnapshot = {
  callbacks: {},
  archive_stats: {
    observed_posts: 20, reviewed_posts: 16, scored_posts: 10, average_harm: 32, median_harm: 20,
    high_harm_posts: 4, harm_levels: {none: 4, low: 2, medium: 0, high: 2, critical: 2},
    posts_with_claims: 8, posts_with_disputed_claims: 4, posts_with_unsupported_claims: 1,
    posts_with_flagged_claims: 5, claim_verdicts: {supported: 4, mixed: 1, disputed: 6, unverifiable: 1},
    oldest_post: '2026-11-02T12:00:00Z', newest_post: '2026-11-25T16:00:00Z',
  },
  weeks: [
    week('2026-11-23', {...empty, observed_posts: 2,
      oldest_post: '2026-11-23T12:00:00Z', newest_post: '2026-11-25T16:00:00Z'}),
    week('2026-11-16', selected),
    week('2026-11-09', previous),
    week('2026-11-02', {...empty, observed_posts: 2, reviewed_posts: 2, scored_posts: 2,
      average_harm: 0, median_harm: 0, harm_levels: {...empty.harm_levels, none: 2},
      oldest_post: '2026-11-02T12:00:00Z', newest_post: '2026-11-08T16:00:00Z'}),
    week('2026-10-26'), week('2026-10-19'), week('2026-10-12'), week('2026-10-05'),
  ],
  word_usage: {text_posts: 12, terms: [tax, vote], by_posts: [vote, tax]},
  examples: {'811': {posted_at: '2026-11-20T15:00:00Z', reviewed: true, excerpt: 'A vote on the tax bill.'}},
};

test.beforeEach(async ({page}) => {
  await page.clock.setFixedTime(new Date('2026-11-25T22:00:00Z'));
  await mockAPI(page);
  await page.route('**/api/editorial', route => route.fulfill({json: snapshot}));
  await page.goto('/#weekly-recap');
});

test('weekly post rates use the right denominators and examples open the exact disputed claim', async ({page}) => {
  const trends = page.getByRole('region', {name: 'Weekly trends'});
  const metric = (name: RegExp) => trends.getByRole('button', {name}).and(trends.locator('[aria-pressed]:not(.recap-trend-bar)'));
  const disputed = metric(/Disputed/i);
  await expect(metric(/Average harm/i)).toHaveAttribute('aria-pressed', 'true');
  await expect(disputed).toHaveAccessibleName(/50%/);
  await disputed.click();
  const bar = trends.locator('.recap-trend-bar[data-week="2026-11-16"]');
  await bar.press('Enter');
  await expect(bar).toHaveAttribute('aria-pressed', 'true');
  await expect(page).toHaveURL(/metric=disputed/);
  await expect(page).toHaveURL(/week=2026-11-16/);
  await page.reload();
  await expect(disputed).toHaveAttribute('aria-pressed', 'true');
  await expect(disputed).toHaveAccessibleName(/75%/);
  await expect(metric(/High or critical harm/i)).toHaveAccessibleName(/50%/);
  await expect(metric(/Unsupported/i)).toHaveAccessibleName(/25%/);
  await expect(metric(/Reviewed/i)).toHaveAccessibleName(/75%/);
  await expect(trends).toContainText(/50 percentage points/i);

  const row = page.getByRole('list', {name: 'Assessed claims by verdict'}).getByRole('button', {name: /Disputed/});
  await expect(row).toContainText('62.5%');
  await row.click();
  const example = page.getByRole('dialog').getByRole('link');
  await expect(example).toContainText(disputedClaim);
  await expect(example).toHaveAttribute('href', '#post-811?review=overview&claim=2');
  await page.keyboard.press('Escape');
  await page.getByLabel('Reporting period').selectOption('');
  await expect(disputed).toHaveAccessibleName(/50%/);
  await expect(page).not.toHaveURL(/week=/);
});

test('a real zero stays distinct from missing scores and an incomplete week has no change', async ({page}) => {
  const trends = page.getByRole('region', {name: 'Weekly trends'});
  const average = trends.getByRole('button', {name: /Average harm/i, pressed: true}).and(trends.locator(':not(.recap-trend-bar)'));
  const zero = trends.locator('.recap-trend-bar[data-week="2026-11-02"]');
  await expect(zero.locator('strong')).toHaveText('0');
  await zero.click();
  await expect(average).toHaveAccessibleName(/\b0\b/);
  await expect(trends.locator('.recap-trend-bar[data-week="2026-11-23"]')).toContainText('—');
  await page.getByLabel('Reporting period').selectOption('2026-11-23');
  await expect(average).toContainText('—');
  await expect(trends).not.toContainText(/percentage points|vs\.? (last|previous) week/i);
  await expect(page.getByRole('list', {name: 'Scored posts by harm level'})).toHaveCount(0);
});

test('term ranking switches between frequency and distinct posts on narrow screens', async ({page}) => {
  await page.setViewportSize({width: 320, height: 640});
  const terms = page.getByRole('region', {name: 'Political names and terms'});
  const first = terms.getByRole('listitem').first();
  await terms.getByRole('button', {name: 'Posts', exact: true}).click();
  await expect(first).toContainText('vote');
  await expect(first).toContainText('5 posts');
  await first.getByRole('button').click();
  await expect(page.getByRole('dialog').getByRole('link')).toHaveAttribute('href', '#post-811');
  await page.keyboard.press('Escape');
  await terms.getByRole('button', {name: 'Mentions', exact: true}).click();
  await expect(first).toContainText('tax');
  await expect(first).toContainText('14 mentions');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
});
