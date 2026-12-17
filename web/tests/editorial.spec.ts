import { readFile } from 'node:fs/promises';
import { test, expect } from '@playwright/test';
import { enableReaderFeatures, fixtureComment, mockAPI, posts, review, selectFeedFilter } from './fixtures';
import { expectCardJudgement, expectCardRatings, expectCardTeaching } from './cardAssertions';
import { captureReceiptPaints, type RecordedWindow } from './receiptPaints';
import { postTags } from '../src/Editorial';
import type { ArchiveStats, EditorialSnapshot, RankingEntry } from '../src/types';

const old = {...posts[0], id: '418', created_at: '2026-11-19T12:00:00Z'};
const editorial: EditorialSnapshot = {
  callbacks: {'501': {post_id: old.id, posted_at: old.created_at, relation: 'opposing_verdicts', claim_excerpt: 'The Apollo 11 landing took place in July 1969.'}},
  word_usage: {text_posts: 9, terms: [{label: 'biden', count: 6, post_count: 2}, {label: 'dumocrats', count: 3, post_count: 1}]},
  weeks: [
    {starts_on: '2026-11-23', observed: 10, reviewed: 3, scored: 2, average_harm: 61.2,
      themes: [{label: 'Elections', count: 2}], uppercase_words: [{label: 'GREAT', count: 7}]},
    {starts_on: '2026-11-16', observed: 4, reviewed: 0, average_harm: null, themes: [], uppercase_words: []},
    {starts_on: '2026-11-09', observed: 2, reviewed: 2, scored: 2, average_harm: 0, themes: [], uppercase_words: []},
    ...['2026-11-02', '2026-10-26', '2026-10-19', '2026-10-12', '2026-10-05'].map(starts_on => ({
      starts_on, observed: 0, reviewed: 0, scored: 0, average_harm: null, themes: [], uppercase_words: [],
    })),
  ],
};

const archiveStats: ArchiveStats = {
  observed_posts: 126, reviewed_posts: 45, scored_posts: 36, median_harm: 31.5,
  harm_levels: {none: 5, low: 10, medium: 13, high: 7, critical: 1},
  posts_with_claims: 18, posts_with_disputed_claims: 7,
  claim_verdicts: {supported: 12, mixed: 5, disputed: 9, unverifiable: 2},
  oldest_post: '2025-04-08T09:00:00Z', newest_post: '2026-11-29T15:00:00Z',
};

test('recap leads with the observation cutoff and opens the posts contributing to each metric', async ({page}) => {
  await page.clock.setFixedTime(new Date('2026-11-25T22:00:00Z'));
  const sample: EditorialSnapshot = {
    ...editorial, archive_stats: {...archiveStats, oldest_post: '2026-11-09T16:00:00Z', newest_post: '2026-11-25T16:00:00Z',
      samples: {disputed: ['418'], unverifiable: ['501'], median: ['500', '501'], scored: ['500', '501'], claims: ['418', '501']}},
    examples: {
      '418': {excerpt: 'The November tax vote was disputed.', posted_at: old.created_at, reviewed: true},
      '500': {excerpt: 'The tax vote took place this week.', posted_at: posts[1].created_at, reviewed: true},
      '501': {excerpt: 'Taxes and household income changed.', posted_at: '2026-11-25T16:00:00Z', reviewed: true},
      '499': {excerpt: 'An archived tax announcement.', posted_at: posts[2].created_at, reviewed: false},
    },
    weeks: [{...editorial.weeks[0], samples: {scored: ['500', '501'], reviewed: ['500', '501'], observed: ['499', '500']},
      themes: [{label: 'Economy', count: 2, post_count: 2, example_ids: ['500', '501']}],
      uppercase_words: [{label: 'TAX', count: 7, post_count: 1, example_ids: ['500']}]}, ...editorial.weeks.slice(1)],
    word_usage: {text_posts: 9, example_ids: ['499', '501'], terms: [
      {label: 'tax', count: 6, post_count: 3, example_ids: ['499', '500', '501']},
      {label: 'trade', count: 5}, {label: 'jobs', count: 4}, {label: 'prices', count: 3, post_count: 2, example_ids: ['499', '501']},
    ]},
  };
  await mockAPI(page);
  await page.route('**/api/editorial', route => route.fulfill({json: sample}));
  await page.route('**/api/editorial/posts/418', route => route.fulfill({json: {item: old, review: review(old.content_text)}}));
  await page.goto('/#weekly-recap');
  const weeks = page.getByRole('region', {name: 'Latest eight weeks'});
  await expect(weeks.getByRole('heading').first()).toHaveText('Week to date');
  await expect(weeks.getByText('Data through Nov 25, 2026 UTC')).toBeInViewport();
  await expect(weeks.locator('.recap-week-volume').first()).toHaveText('10 archived posts · 3 reviewed · 2 scored');
  const earlier = weeks.locator('.recap-previous-weeks');
  await expect(earlier.locator('.recap-week').first()).toBeHidden();
  await earlier.getByText('2 earlier weeks with posts', {exact: true}).press('Enter');
  expect(await weeks.locator('.recap-meter').evaluateAll(meters => {
    const bounds = meters.map(meter => meter.getBoundingClientRect());
    return bounds.length === 2 && bounds.every(box => box.x === bounds[0].x && box.width === bounds[0].width);
  })).toBeTruthy();
  await earlier.locator(':scope > summary').press('Enter');
  await expect(weeks.getByText('5 weeks before archive coverage')).toBeVisible();
  await weeks.getByRole('button', {name: '2 scored', exact: true}).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('link')).toHaveCount(2);
  await expect(dialog.getByRole('link').first()).toHaveAttribute('href', '#post-500?review=overview');
  await page.keyboard.press('Escape');
  await expect(weeks.getByRole('button', {name: '2 scored', exact: true})).toBeFocused();
  await weeks.getByText('Weekly patterns').click();
  await weeks.getByRole('button', {name: /TAX.*7 mentions.*1 post/}).click();
  await expect(dialog.getByRole('link')).toHaveAttribute('href', '#post-500');
  await page.keyboard.press('Escape');
  const terms = page.getByRole('region', {name: 'Political names and terms'});
  await expect(terms.getByRole('button', {name: /prices/})).toHaveCount(0);
  await terms.getByText('1 more term', {exact: true}).press('Enter');
  await terms.getByRole('button', {name: /prices.*3 mentions.*2 posts/}).press('Enter');
  await expect(dialog.getByRole('link')).toHaveCount(2);
  await page.keyboard.press('Escape');
  await terms.getByRole('button', {name: /tax.*6 mentions.*3 posts/}).click();
  await expect(dialog.getByRole('link')).toHaveCount(3);
  await expect(dialog.getByRole('link', {name: /Original on Truth Social/})).toHaveAttribute('href', 'https://truthsocial.com/@realDonaldTrump/posts/499');
  await page.keyboard.press('Escape');
  const verdicts = page.getByRole('list', {name: 'Assessed claims by verdict'});
  await verdicts.getByRole('button', {name: /Unsupported/}).click();
  await expect(dialog.getByRole('link')).toHaveAttribute('href', '#post-501?review=overview');
  await page.keyboard.press('Escape');
  await verdicts.getByRole('button', {name: /Disputed/}).click();
  await dialog.getByRole('link').click();
  await expect(page).toHaveURL(/#post-418\?review=overview$/);
  await expect(dialog.getByRole('button', {name: 'Close review'})).toBeFocused();
  await expect(dialog.locator('.review-appendix')).not.toHaveAttribute('open');
});

test('archive separates editorial labels, counts affected posts once and opens the selected claim first', async ({page}) => {
  await mockAPI(page);
  const claim = 'The project opened on Friday.';
  const item = {...posts[0], id: '811', content_text: 'The budget was approved. Work began in March. ' + claim};
  const result = review(item.content_text);
  const fact = result.fact_check!;
  fact.claims = [fact.claims[0], {...fact.claims[0], claim: 'Work began in March.'},
    {claim, verdict: 'unverifiable', source_urls: [], explanation: 'The records provide no opening date.'}];
  result.harm_composition!.claim_risks = [{claim_index: 2, points: 10, editorial_label: 'unsupported'}];
  const stats: ArchiveStats = {...archiveStats, posts_with_flagged_claims: 12, posts_with_unsupported_claims: 2,
    editorial_lie_claims: 1, scored_unsupported_claims: 2,
    samples: {supported: [item.id], unsupported: [item.id], editorial_lie: [old.id]},
    claim_examples: {supported: {[item.id]: {claim: 'Work began in March.', claim_index: 1, points: null}},
      unsupported: {[item.id]: {claim, claim_index: 2, points: 10}},
      editorial_lie: {[old.id]: {claim: 'The tax vote was unanimous.', claim_index: 1, points: 20}}}};
  const examples = {[item.id]: {reviewed: true, excerpt: 'Unrelated caption', posted_at: item.created_at},
    [old.id]: {reviewed: true, excerpt: '', posted_at: old.created_at}};
  await page.route('**/api/editorial', route => route.fulfill({json: {...editorial, archive_stats: stats, examples}}));
  await page.route('**/api/editorial/posts/' + item.id, route => route.fulfill({json: {item, review: result}}));
  await page.goto('/#weekly-recap');
  const claims = page.getByRole('region', {name: 'Factual claims'});
  await expect(claims).toContainText('28 assessed claims');
  await expect(claims).toContainText('12 of 18 posts with claims (66.7%)');
  const rows = claims.getByRole('listitem');
  await expect(rows.locator('strong')).toHaveText(['12', '5', '9', '1', '1']);
  const dialog = page.getByRole('dialog');
  await claims.getByRole('button', {name: /^Supported\s/}).click();
  await expect(dialog.getByRole('link')).toContainText('Work began in March.');
  await expect(dialog.getByRole('link')).toHaveAttribute('href', '#post-811?review=overview&claim=2');
  await expect(dialog).not.toContainText('Unrelated caption');
  await page.keyboard.press('Escape');
  await claims.getByRole('button', {name: /^Lie\s/}).click();
  await expect(dialog).not.toContainText(/\beditorial\b/i);
  await expect(dialog.getByRole('link')).toContainText('20/30 risk');
  await page.keyboard.press('Escape');
  await claims.getByRole('button', {name: /Unsupported/}).click();
  await expect(dialog.getByRole('link')).toContainText(claim);
  await expect(dialog.getByRole('link')).toContainText('10/30 risk');
  await expect(dialog).not.toContainText('Unrelated caption');
  await dialog.getByRole('link').click();
  await expect(page).toHaveURL(/#post-811\?review=overview&claim=3$/);
  const first = dialog.locator('#review-facts .claim').first();
  await expect(first).toHaveAccessibleName('Claim 3');
  await expect(first).toContainText('Unsupported · 10/30 risk');
  await expect(first).toContainText('The records provide no opening date.');
  await expect(first).not.toContainText('Awaiting source verification');
});

test('archive overview distinguishes dated posts, scored posts and assessed claims', async ({page, isMobile}, info) => {
  await mockAPI(page);
  await page.route('**/api/editorial', route => route.fulfill({json: {...editorial, archive_stats: archiveStats}}));
  await page.goto('/#weekly-recap');
  const archive = page.getByRole('region', {name: 'Trump’s post archive'});
  await expect(archive.getByText(/Apr 8, 2025.+Nov 29, 2026/)).toBeVisible();
  await expect(archive.getByText('45 of 126 dated posts reviewed.')).toBeVisible();
  const harm = archive.getByRole('region', {name: 'Harm scores'});
  await expect(harm.getByText('31.5/100 median')).toBeVisible();
  await expect(harm.getByText('36 scored posts of 45 reviewed')).toBeVisible();
  const levels = harm.getByRole('list', {name: 'Scored posts by harm level'});
  await expect(levels.getByRole('listitem')).toHaveCount(5);
  await expect(levels.getByRole('listitem').filter({hasText: 'Moderate'}).locator('strong')).toHaveText('13');
  await expect(levels.getByText('36.1%')).toBeVisible();
  const claims = archive.getByRole('region', {name: 'Factual claims'});
  await expect(claims.getByText('28 assessed claims')).toBeVisible();
  await expect(claims.locator('.recap-post-rate')).toContainText('7 of 18 posts with assessed claims had a dispute (38.9%)');
  const verdicts = claims.getByRole('list', {name: 'Assessed claims by verdict'});
  await expect(verdicts.getByRole('listitem')).toHaveCount(4);
  await expect(verdicts.getByRole('listitem').filter({hasText: 'Disputed'}).locator('strong')).toHaveText('9');
  await expect(verdicts.getByText('32.1%')).toBeVisible();
  await expect(page.getByRole('region', {name: 'Latest eight weeks'}).getByText('10 archived posts · 3 reviewed · 2 scored')).toBeVisible();
  const harmBox = (await harm.boundingBox())!;
  const claimBox = (await claims.boundingBox())!;
  if (isMobile) expect(claimBox.y).toBeGreaterThanOrEqual(harmBox.y + harmBox.height);
  else expect(claimBox.y).toBe(harmBox.y);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
  await page.screenshot({path: info.outputPath('archive-stats.png'), fullPage: true});
  await page.emulateMedia({colorScheme: 'dark', reducedMotion: 'reduce'});
  await page.screenshot({path: info.outputPath('archive-stats-dark.png'), fullPage: true});
});

test('archive distinguishes missing evidence, a zero harm score and an empty archive', async ({page}) => {
  const stats: ArchiveStats = {
    observed_posts: 1, reviewed_posts: 1, scored_posts: 0, median_harm: null,
    harm_levels: {none: 0, low: 0, medium: 0, high: 0, critical: 0},
    posts_with_claims: 0, posts_with_disputed_claims: 0,
    claim_verdicts: {supported: 0, mixed: 0, disputed: 0, unverifiable: 0},
    oldest_post: '2026-11-29T15:00:00Z', newest_post: '2026-11-29T15:00:00Z',
  };
  await mockAPI(page);
  await page.route('**/api/editorial', route => route.fulfill({json: {weeks: [], callbacks: {}, archive_stats: stats}}));
  await page.goto('/#weekly-recap');
  const archive = page.getByRole('region', {name: 'Trump’s post archive'});
  await expect(archive).toContainText('1 of 1 dated post reviewed.');
  await expect(archive).toContainText('No evidence-backed scores yet.');
  await expect(archive).toContainText('No claims assessed.');
  await expect(archive.getByRole('list')).toHaveCount(0);
  Object.assign(stats, {scored_posts: 1, median_harm: 0});
  stats.harm_levels.none = 1;
  await page.reload();
  await expect(archive.getByText('0/100 median')).toBeVisible();
  await expect(archive.getByRole('listitem').filter({hasText: 'Minimal'})).toContainText('100%');
  Object.assign(stats, {observed_posts: 0, reviewed_posts: 0, scored_posts: 0, median_harm: null, oldest_post: null, newest_post: null});
  stats.harm_levels.none = 0;
  await page.reload();
  await expect(page.getByText('No dated posts in the archive yet.')).toHaveCount(1);
  await expect(archive.getByRole('list')).toHaveCount(0);
  await expect(archive).not.toContainText('median');
});

test('weekly trends distinguish posts from claims and explain a missing week at 200% text size', async ({page}) => {
  const stats = {...archiveStats, average_harm: 36.9, high_harm_posts: 8, posts_with_unsupported_claims: 2};
  const latest = {...editorial.weeks[0], reviewed: 0, scored: 0, average_harm: null, stats: {
    ...stats, observed_posts: 10, reviewed_posts: 0, scored_posts: 0, posts_with_claims: 0, average_harm: null,
  }};
  await mockAPI(page);
  await page.route('**/api/editorial', route => route.fulfill({json: {weeks: [latest], callbacks: {}, archive_stats: stats}}));
  await page.setViewportSize({width: 320, height: 640});
  await page.goto('/#weekly-recap');
  await page.addStyleTag({content: 'html { font-size: 200%; }'});
  const trends = page.getByRole('region', {name: 'Weekly trends'});
  await expect(trends.getByText(/Nov 23.*29.*No scored posts/)).toBeVisible();
  const score = trends.getByRole('button', {name: /Average harm/}).locator('strong');
  await expect(score).toHaveText('36.9/100');
  expect(await score.evaluate(el => el.clientHeight <= Math.ceil(parseFloat(getComputedStyle(el).lineHeight)))).toBeTruthy();
  await expect(trends.getByRole('button', {name: /Posts with disputed claims/})).toContainText('38.9%');
  await trends.getByRole('button', {name: /Posts with unsupported claims/}).click();
  await expect(trends.getByText(/No assessed claims/)).toBeVisible();
  await trends.getByRole('button', {name: /Reviewed/}).click();
  await expect(trends.locator('.recap-trend-bar strong')).toHaveText('0%');
  await expect(trends.locator('.recap-latest-gap')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
});

test('rare verdicts and large counts stay readable with enlarged text on a narrow screen', async ({page}) => {
  const stats: ArchiveStats = {
    ...archiveStats, observed_posts: 16000, reviewed_posts: 12500, scored_posts: 12345, median_harm: 0,
    harm_levels: {none: 12344, low: 0, medium: 0, high: 0, critical: 1},
    posts_with_claims: 10300, posts_with_disputed_claims: 1,
    claim_verdicts: {supported: 11999, mixed: 0, disputed: 1, unverifiable: 0},
  };
  await mockAPI(page);
  await page.route('**/api/editorial', route => route.fulfill({json: {weeks: [], callbacks: {}, archive_stats: stats}}));
  await page.setViewportSize({width: 320, height: 568});
  await page.goto('/#weekly-recap');
  await page.addStyleTag({content: 'html { font-size: 200%; }'});
  const verdicts = page.getByRole('list', {name: 'Assessed claims by verdict'});
  await expect(verdicts.getByText('11,999')).toBeVisible();
  await expect(verdicts.getByRole('listitem').filter({has: page.getByText('Supported', {exact: true})})).toContainText('>99.9%');
  await expect(verdicts.getByRole('listitem').filter({hasText: 'Disputed'})).toContainText('<0.1%');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
});

test('ALL CAPS tags exclude the author’s name and attached signature', () => {
  const tags = (text: string) => postTags({...posts[0], content_text: text});
  const words = 'TRADE JOBS COSTS PRICES';
  for (const signature of [
    'President DONALD J. TRUMP', 'PRESIDENT DONALD JOHN TRUMP', 'President DJT https://example.org/NEWS',
    'THANK YOU FOR YOUR ATTENTION TO THIS MATTER! PRESIDENT DJT', 'D.J.T.', '@REALDONALDTRUMP', 'TRUMP’S',
    'SINCERELY YOURS, PRESIDENT DJT', 'RESPECTFULLY, @REALDONALDTRUMP.',
    'DONALD J. TRUMP, THE 47TH PRESIDENT OF THE UNITED STATES',
  ]) expect(tags(`${words}.\n\n${signature}`)).not.toContain('ALL CAPS Alert');
  expect(tags(`${words} @NEWS / www.example.test/HEADLINES`)).not.toContain('ALL CAPS Alert');
  expect(tags(`${words} TODAY! President DONALD J. TRUMP`)).toContain('ALL CAPS Alert');
  expect(tags('THE PRESIDENT WANTS LOWER PRICES.')).not.toContain('ALL CAPS Alert');
  expect(tags('THANK YOU FOR YOUR ATTENTION TO THIS MATTER!')).not.toContain('ALL CAPS Alert');
  expect(tags('THE REPORT CALLED ATTENTION TO THIS MATTER TODAY.')).toContain('ALL CAPS Alert');
  expect(tags('THE AND BUT WITH THEIR THIS THE THE')).not.toContain('ALL CAPS Alert');
});

test('Home withholds pending work and opens the saved report from the reviewed post', async ({page}, info) => {
  await mockAPI(page, {savedFirstOnly: true, delay: 4000});
  await page.route('**/api/editorial', route => route.fulfill({json: editorial}));
  await page.goto('/');
  await expect(page.getByText('1 reviewed post', {exact: true})).toBeVisible();
  await expect(page.getByText('1 in review', {exact: true})).toHaveCount(0);
  await expect(page.getByTestId('post-card')).toHaveCount(1);
  await expect(page.getByRole('button', {name: 'Refresh feed', exact: true})).toHaveCount(1);
  await expect(page.getByRole('searchbox', {name: 'Search reviewed archive', exact: true})).toHaveCount(1);
  const card = page.getByTestId('post-card').first();
  await expectCardRatings(card, '12/100', 'Supported', '0/60');
  await expect(card.getByRole('group', {name: 'Original post'}).locator('.original-text')).toHaveText(posts[0].content_text);
  await expect(card).not.toContainText('NASA records the lunar landing on July 20, 1969.');
  await expect(card).not.toContainText(/3[.,]4[Kk]|21[.,]8[Kk]|3,400|21,800/);
  await card.screenshot({path: info.outputPath('feed-card.png')});
  await card.getByRole('button', {name: 'Review & sources'}).click();
  const report = page.getByRole('dialog').getByTestId('actual-truth');
  await expect(report).toContainText('NASA records the lunar landing on July 20, 1969.');
  await expect(page.getByRole('dialog').getByRole('region', {name: 'Sources', exact:true}).getByRole('link', {name: 'Apollo 11 — NASA'})).toHaveAttribute('href', 'https://www.nasa.gov/mission/apollo-11/');
  const engagement = page.getByRole('dialog').getByRole('region', {name: 'Engagement on Truth Social'});
  await expect(engagement).toBeHidden();
  await page.getByRole('dialog').getByText('Review details', {exact: true}).click();
  await expect(engagement.locator('dt')).toHaveText(['Replies', 'ReTruths', 'Likes']);
  await expect(engagement.locator('dd')).toHaveText(['1,250', '3,400', '21,800']);
});

test('filters and sharing preserve the editorial score without accessing community ratings', async ({page}, info) => {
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
  media.fact_check!.verdict = 'no_verifiable_claim';
  media.fact_check!.fact_check_status = 'no_verifiable_claim';
  media.fact_check!.summary = 'The image shows water covering a tree-lined park.';
  media.fact_check!.content_harm.findings = [];
  const stats = await mockAPI(page, {savedReads: true, savedReviews: {'501': major, '500': media}});
  const priorVoter = 'ab5dd198-f1c7-438d-821c-1c06d0e0078a';
  await page.addInitScript(id => localStorage.setItem('truthsorta-rating-browser', id), priorVoter);
  await page.route('**/api/feed?limit=10', route => route.fulfill({json: {posts: [posts[0], {...posts[1], content_text: ''}], next_cursor: null}}));
  await page.route('**/api/editorial', route => route.fulfill({json: editorial}));
  await page.addInitScript(captureReceiptPaints);
  await page.goto('/');
  const cards = page.getByTestId('post-card');
  await expect(page.getByRole('tab', {selected: true})).toHaveAccessibleDescription('Filter: With claims');
  await expect(cards).toHaveCount(1);
  await expect(page.locator('#post-500')).toHaveCount(0);
  await selectFeedFilter(page, 'All reviewed');
  await expect(cards).toHaveCount(2);
  const empty = page.locator('#post-500');
  await expectCardRatings(empty, '0/100', 'No checkable claim identified');
  await expect(empty.getByTestId('ranked-teaching')).toHaveCount(0);
  await expect(empty.locator('.bible-judgement')).toHaveCount(0);
  await expect(empty).not.toContainText(media.fact_check!.summary);
  await empty.getByTestId('harm-meter').click();
  const mediaReview = page.getByRole('dialog').getByTestId('actual-truth');
  await expect(mediaReview).toContainText('No checkable claim identified', {useInnerText: true});
  await expect(mediaReview).toContainText('0/100', {useInnerText: true});
  await expect(mediaReview).toContainText(media.fact_check!.summary, {useInnerText: true});
  await page.getByRole('button', {name: 'Close review'}).click();
  await selectFeedFilter(page, 'With claims');
  await expect(cards).toHaveCount(1);
  await selectFeedFilter(page, 'High harm');
  await expect(cards.getByTestId('harm-meter')).toContainText('68/100');
  await expect(cards.locator('.community-rating')).toHaveCount(0);
  await expect(cards).not.toContainText('Rate the harm');
  await expectCardRatings(cards, '68/100', 'Disputed', '30/60');
  await expectCardJudgement(cards, 'REBUKE');
  await expect(cards.getByTestId('ranked-teaching')).toBeVisible();
  const pendingDownload = page.waitForEvent('download');
  await cards.getByRole('button', {name: 'Share as image'}).click();
  const download = await pendingDownload;
  expect(download.suggestedFilename()).toBe('truthsorta-501.png');
  await download.saveAs(info.outputPath('receipt.png'));
  const png = await readFile(info.outputPath('receipt.png'));
  expect(png.subarray(1, 4).toString()).toBe('PNG');
  expect(png.readUInt32BE(16)).toBe(880);
  expect(png.readUInt32BE(20)).toBeGreaterThan(350);
  expect(png.readUInt32BE(20)).toBeLessThan(850);
  const receiptText = await page.evaluate(() => (window as RecordedWindow).receiptPaints.map(row => row.text).join(' '));
  expect(receiptText).toContain('68/100');
  expect(receiptText).toContain('Factuality risk 30/60 · Disputed');
  expect(receiptText).not.toMatch(/community rating|rate the harm/i);
  expect(stats.ratingLookups).toHaveLength(0);
  expect(stats.ratingSubmissions).toHaveLength(0);
  expect(await page.evaluate(() => localStorage.getItem('truthsorta-rating-browser'))).toBe(priorVoter);
});

test('full post cards carry through bookmarks and archive, and replies export under their own author', async ({page}) => {
  const highlighted = 'Only fools ask for the record.';
  const item = {...posts[0], content_text: [posts[0].content_text, highlighted, 'The archived record continues. '.repeat(30) + 'Final words.'].join('\n\n')};
  const saved = review(item.content_text);
  const claim = saved.fact_check!.claims[0].claim;
  saved.fact_check!.content_harm.findings[0].excerpt = highlighted;
  saved.christlike = {verdict: 'aligns', rubric_version: 'fixture', signals: [{
    trait: 'truthful_speech', direction: 'supports', behavior: 'Checking the historical record', source: 'text', excerpt: claim,
    scripture: {reference: '1 Thessalonians 5:21', teaching: 'Test what you hear.', url: 'https://ebible.org/eng-web/1TH05.htm#V21'},
    conduct: 'The writer cites a documented milestone.', application: 'Check a date against the historical record.',
  }]};
  const reply = fixtureComment(0);
  const replyReview = review(reply.content_text);
  replyReview.christlike = {verdict: 'in_tension', rubric_version: 'fixture', signals: [{
    trait: 'compassion', direction: 'clashes', behavior: 'Insulting a reader', source: 'text', excerpt: reply.content_text,
    scripture: {reference: 'Matthew 5:22', teaching: 'Avoid contempt.', url: 'https://ebible.org/eng-web/MAT05.htm#V22'},
    application: 'The insult attacks the speaker personally.',
  }]};
  await mockAPI(page, {partial: true, savedReads: true, savedReviews: {[item.id]: saved, [reply.id]: replyReview}});
  await page.route('**/api/feed?limit=10', route => route.fulfill({json: {posts: [item], next_cursor: null}}));
  await page.route('**/api/editorial/posts/501', route => route.fulfill({json: {item, review: saved}}));
  await page.addInitScript(captureReceiptPaints);
  await page.goto('/');
  const card = page.getByTestId('post-card');
  async function checkPost() {
    await expectCardRatings(card, '12/100', 'Supported', '0/60');
    await expect(card.locator('.community-rating')).toHaveCount(0);
    await expect(card.getByRole('link', {name: '@realDonaldTrump', exact: true})).toBeVisible();
    const original = card.getByRole('group', {name: 'Original post'});
    await expect(original.locator('.original-text')).toHaveText(item.content_text);
    await expectCardTeaching(card, 'Test all things, and hold firmly that which is good.', '1 Thessalonians 5:21',
      'https://ebible.org/eng-web/1TH05.htm#V21', 'Amen');
    await expect(card).not.toContainText(saved.christlike!.signals[0].conduct!);
    await expect(card).not.toContainText(saved.fact_check!.claims[0].explanation);
    const passage = original.getByTestId('passage-highlight').filter({hasText: highlighted}).getByRole('button');
    await passage.press('Enter');
    const detail = page.getByRole('dialog', {name: 'Review & sources', exact: true});
    await expect(detail.locator('.selected-passage > span')).toHaveText(highlighted);
    await expect(detail.locator('.selected-passage')).toHaveAccessibleName(/@realDonaldTrump/);
    await page.keyboard.press('Escape');
    await expect(passage).toBeFocused();
  }
  await checkPost();
  await card.getByRole('button', {name: 'Bookmark post'}).click();
  await page.getByRole('link', {name: 'Bookmarks', exact: true}).click();
  await checkPost();
  await card.getByRole('link', {name: 'Open post from', exact: false}).click();
  await expect(page.getByRole('heading', {name: 'Archived post'})).toBeVisible();
  await checkPost();
  await expect(card.getByRole('button', {name: 'Read more'})).toHaveCount(0);
  await expect(card.getByRole('button', {name: 'Share as image'})).toBeVisible();
  await card.getByRole('button', {name: 'Show first 100 comments'}).click();
  const comment = card.getByTestId('comment').first();
  await expectCardRatings(comment, '12/100', 'Unverifiable opinion');
  await expect(comment.locator('.community-rating')).toHaveCount(0);
  await expect(comment.getByRole('link', {name: '@reader1'})).toBeVisible();
  await expect(comment.getByRole('group', {name: 'Original comment'}).locator('.original-text')).toHaveText(reply.content_text);
  await expectCardTeaching(comment, 'Whoever says, ‘You fool!’ will be in danger of the fire of Gehenna.', 'Matthew 5:22',
    'https://ebible.org/eng-web/MAT05.htm#V22', 'Rebuke');
  await expect(comment).not.toContainText(replyReview.christlike.signals[0].application);
  await expect(comment).not.toContainText(replyReview.fact_check!.content_harm.findings[0].explanation);
  await comment.getByRole('button', {name: 'More actions'}).click();
  await expect(comment.getByRole('link', {name: 'Original reply on Truth Social'})).toHaveAttribute('href', `https://truthsocial.com/@reader1/posts/${reply.id}`);
  const download = page.waitForEvent('download');
  await comment.getByRole('button', {name: 'Share as image'}).click();
  expect((await download).suggestedFilename()).toBe(`truthsorta-${reply.id}.png`);
  const paints = await page.evaluate(() => (window as RecordedWindow).receiptPaints.map(row => row.text).join(' ').replace(/\s+/g, ' '));
  expect(paints).toContain('Original comment');
  expect(paints).toContain('@reader1');
  expect(paints).toContain(reply.content_text);
  expect(paints).toContain('In reply to @realDonaldTrump');
});

test('reviewed framing is reachable from empty filters and a rejected quote cannot qualify as high harm', async ({page}) => {
  const phrase = 'They should be expelled.';
  const post = {...posts[0], content_text: `The flyer says “${phrase}” I reject that demand.`};
  const saved = review(post.content_text, 0, 'opinion');
  saved.has_post_claim = false;
  Object.assign(saved.harm!, {score: 75, level: 'critical'});
  Object.assign(saved.fact_check!.content_harm.findings[0], {excerpt: phrase, target: 'the neighbors', category: 'scapegoating'});
  await mockAPI(page, {savedReads: true, savedReviews: {[post.id]: saved}});
  await page.route('**/api/feed?limit=10', route => route.fulfill({json: {posts: [post], next_cursor: null}}));
  await page.goto('/');
  const allReviews = page.getByRole('button', {name: 'Show all reviewed posts'});
  await allReviews.click();
  const card = page.getByTestId('post-card');
  await expect(card.getByRole('group', {name: 'Original post'}).locator('.original-text')).toHaveText(post.content_text);
  await expect(card.getByTestId('actual-truth')).toHaveCount(0);
  await expect(card.locator('.rank-targets')).toHaveCount(0);
  await expect(card.getByTestId('harm-meter')).not.toContainText('/100');
  await card.getByRole('button', {name: 'Review & sources'}).click();
  const detail = page.getByRole('dialog');
  await expect(detail.getByTestId('actual-truth')).toContainText('The surrounding wording qualifies or rejects this passage.', {useInnerText: true});
  await detail.getByText('Review details', {exact: true}).click();
  await expect(detail.getByRole('heading', {name: 'Targets', exact: true})).toHaveCount(0);
  await detail.getByRole('button', {name: 'Close review'}).click();
  await selectFeedFilter(page, 'High harm');
  await expect(card).toHaveCount(0);
  await expect(allReviews).toBeVisible();
});

test('the article preserves sourced corrections, evidence gaps and an attributed reading of the rhetoric', async ({page}) => {
  const wording = 'Only fools question the dates.';
  const first = {...posts[0], content_text: 'Apollo 11 first landed in 1970. ' + wording};
  const checked = review(first.content_text, 0, 'disputed');
  const fact = checked.fact_check!;
  const secondCitation = {
    title: 'Apollo 11 mission timeline and transcript of the first crewed lunar landing',
    url: 'https://www.nasa.gov/history/alsj/a11/a11.html',
  };
  const contextCitation = {title: 'Mission briefing transcript', url: 'https://example.org/mission-briefing'};
  fact.sources.push(secondCitation, contextCitation);
  fact.claims[0].source_urls.push(secondCitation.url);
  fact.claims.push(
    {claim: 'An unrelated local event was the largest on record.', verdict: 'unverifiable', explanation: 'The local register has no comparable attendance figures.', source_urls: []},
    {claim: 'The government also released a briefing.', verdict: 'supported', explanation: 'This statement has only an unsafe link.', source_urls: ['javascript:alert(1)']},
    {claim: 'The mission carried three astronauts.', verdict: 'supported', explanation: 'NASA names the three Apollo 11 crew members.', source_urls: [contextCitation.url]},
  );
  fact.claim_research = [{claim_index: 1, status: 'inconclusive', query: 'Local event record', sources_reviewed: 1}];
  Object.assign(fact.content_harm.findings[0], {
    excerpt: wording, explanation: 'The wording dismisses the people asking for evidence instead of answering the date question.',
    source_urls: [fact.claims[0].source_urls[0], contextCitation.url],
  });
  fact.content_harm.findings.push({...fact.content_harm.findings[0], status: 'possible', confidence: 'high',
    explanation: 'Speculation about private intent.'});
  const unresolved = review(posts[1].content_text, 1, 'unverifiable');
  Object.assign(unresolved.fact_check!, {sources_checked: false, fact_check_status: 'insufficient_evidence'});
  unresolved.fact_check!.claims[0].explanation = 'The public records reviewed did not establish the reported date.';
  const stats = await mockAPI(page, {savedReads: true, savedReviews: {'501': checked, '500': unresolved}});
  await page.route('**/api/feed?limit=10', route => route.fulfill({json: {posts: [first, posts[1]], next_cursor: null}}));

  await page.goto('/');
  const post = page.locator('#post-501');
  await expect(post.getByTestId('actual-truth')).toHaveCount(0);
  await expect(post.getByRole('link', {name: 'Apollo 11 — NASA'})).toHaveCount(0);
  await expect(post).not.toContainText('NASA records the lunar landing on July 20, 1969.');
  const initialBatches = stats.batchCalls;
  await post.getByRole('button', {name: 'Review & sources'}).click();
  const dialog = page.getByRole('dialog');
  const report = dialog.getByTestId('actual-truth');
  const claims = report.locator('.claim');
  await expect(claims.nth(0)).toContainText('NASA records the lunar landing on July 20, 1969.', {useInnerText: true});
  await expect(claims.nth(1)).toContainText('Insufficient public data', {useInnerText: true});
  await expect(claims.nth(1)).toContainText('The local register has no comparable attendance figures.', {useInnerText: true});
  await expect(report).toContainText('dismisses the people asking for evidence', {useInnerText: true});
  await expect(report.locator('q')).toHaveText(wording);
  await expect(report).not.toContainText('Speculation about private intent');
  await expect(claims.nth(3)).toBeHidden();
  await report.getByText('2 more claims', {exact: true}).click();
  await expect(claims.nth(2)).toContainText(/await(?:s|ing) source verification/i, {useInnerText: true});
  await expect(claims.nth(3)).toContainText('NASA names the three Apollo 11 crew members.', {useInnerText: true});
  await expect(report.getByRole('link')).toHaveCount(0);
  const sources = dialog.getByRole('region', {name: 'Sources', exact: true});
  await expect(sources.getByRole('listitem')).toHaveCount(3);
  const citation = sources.getByRole('link', {name: 'Apollo 11 — NASA'});
  await expect(citation).toHaveAttribute('href', 'https://www.nasa.gov/mission/apollo-11/');
  const timeline = sources.getByRole('link', {name: secondCitation.title, exact: true});
  await expect(timeline).toHaveText(secondCitation.title);
  await expect(timeline).toHaveAttribute('href', secondCitation.url);
  await expect(sources.getByRole('link', {name: contextCitation.title})).toHaveAttribute('href', contextCitation.url);
  await expect(dialog.locator('a[href^="javascript:"]')).toHaveCount(0);
  await page.getByRole('button', {name: 'Close review'}).click();

  await selectFeedFilter(page, 'All reviewed');
  const second = page.locator('#post-500');
  await expect(second.locator('.card-fact-trigger .fact-badge')).toHaveText('Insufficient public data');
  await expect(second.locator('.rank-factuality-risk')).toHaveCount(0);
  await expect(second.getByTestId('actual-truth')).toHaveCount(0);
  await second.getByRole('button', {name: 'Review & sources'}).click();
  const unavailable = page.getByRole('dialog').getByTestId('actual-truth');
  await expect(unavailable).toContainText('Insufficient public data', {useInnerText: true});
  await expect(unavailable).toContainText('The public records reviewed did not establish the reported date.', {useInnerText: true});
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
  expect(stats.batchCalls).toBe(initialBatches);
  expect(stats.reviews).toHaveLength(0);
  expect(stats.freshCalls).toBe(0);
});

test('a long finding keeps the population restriction beside its conclusion', async ({page}) => {
  const item = {...posts[0], id: '409', content_text: 'The agency says its staff grew by 10 percent.'};
  const conclusion = 'The annual report records a 10 percent rise in staff.';
  const qualification = 'The count covers full-time employees only.';
  const methodology = 'The agency collected figures from payroll offices and published the underlying table in its final accounting report.';
  const explanation = [conclusion, methodology,
    'Separate sections describe staffing changes by department, give the original response rate, and explain the timing of the quarterly survey.',
    'The data appendix includes the names of each reporting unit, the format of the survey, and a breakdown by broad occupation.', qualification].join(' ');
  const source = {title: 'Annual staffing report', url: 'https://records.example.org/staffing'};
  const saved = review(item.content_text);
  Object.assign(saved.fact_check!, {summary: conclusion, sources: [source],
    claims: [{claim: item.content_text, verdict: 'supported', explanation, source_urls: [source.url]}]});
  saved.fact_check!.content_harm.findings = [];
  await mockAPI(page);
  await page.route('**/api/editorial/posts/409', route => route.fulfill({json: {item, review: saved}}));
  await page.goto('/#post-409?review=overview');

  const dialog = page.getByRole('dialog');
  const claim = dialog.getByTestId('actual-truth').locator('.claim');
  const details = dialog.locator('.review-appendix');
  await expect(details).not.toHaveAttribute('open');
  await expect(claim).toContainText(conclusion, {useInnerText: true});
  await expect(claim).toContainText(qualification, {useInnerText: true});
  await expect(claim).not.toContainText(methodology, {useInnerText: true});
  await expect(dialog.getByRole('region', {name: 'Sources'}).getByRole('link', {name: source.title})).toHaveAttribute('href', source.url);
  await details.getByText('Review details', {exact: true}).press('Enter');
  await expect(details).toContainText(explanation, {useInnerText: true});
});

test('long shared receipts include the complete original alongside the saved evidence and footer', async ({page}, info) => {
  const evidence = 'This is the specific claim that the saved review addresses.';
  const opening = 'An unrelated allegation comes first.';
  const item = {...posts[0], content_text: opening + ' ' + 'Opening remarks about the event. '.repeat(18) + evidence + ' Closing remarks.'};
  const result = review(item.content_text, 0, 'disputed');
  const fact = result.fact_check!;
  fact.claims[0].claim = evidence;
  Object.assign(fact.content_harm.findings[0], {excerpt: evidence, explanation: 'The review covers this specific claim.'});
  fact.content_harm.findings.unshift({...fact.content_harm.findings[0], excerpt: opening});
  result.christlike = {verdict: 'in_tension', rubric_version: 'fixture', signals: [{
    trait: 'truthful_speech', direction: 'clashes', behavior: 'An assertion contradicted by evidence',
    source: 'reviewed_claim', excerpt: evidence, application: 'Correct the record.',
    scripture: {reference: 'Ephesians 4:25', teaching: 'Speak truthfully.', url: 'https://example.com/scripture'},
  }]};
  await mockAPI(page, {savedReads: true, savedReviews: {[item.id]: result}});
  await page.route('**/api/feed?limit=10', route => route.fulfill({json: {posts: [item], next_cursor: null}}));
  await page.addInitScript(captureReceiptPaints);
  await page.goto('/');
  const download = page.waitForEvent('download');
  await page.getByRole('button', {name: 'Share as image'}).click();
  await (await download).saveAs(info.outputPath('long-receipt.png'));
  const paints = await page.evaluate(() => (window as RecordedWindow).receiptPaints);
  const text = paints.map(row => row.text).join(' ').replace(/\s+/g, ' ');
  expect(text).toContain('Original post');
  expect(paints.filter(row => row.size === 34).map(row => row.text).join('')).toBe(item.content_text);
  expect(text).toContain('Reprehensio');
  expect(text).toContain('putting away falsehood');
  expect(text).toContain('Apollo 11 — NASA');
  expect(text).toContain('Ephesians 4:25 (WEB)');
  expect(text).toContain('truthsocial.com/@realDonaldTrump/posts/501');
  expect(text).toContain('truthsorta.com/#post-501');
  expect(paints.every(row => row.x + row.width < row.canvasWidth &&
    row.y + row.size + 20 <= row.canvasHeight)).toBeTruthy();
  expect(paints[0].canvasHeight).toBeGreaterThan(850);
});

test('a long sentence keeps the original wording, complete correction and exact review link', async ({page}, info) => {
  const id = '1234567890'.repeat(6) + '1234';
  const claim = 'Apollo 11 landed on the Moon in 1970';
  const originalUrl = `truthsocial.com/@realDonaldTrump/posts/${id}`;
  const item = {...posts[0], id, account: {...posts[0].account, acct: 'realDonaldTrump@truthsocial.com'}, url: `https://${originalUrl}?ref=archive`,
    content_text: 'The briefing began with ' + 'details and observations '.repeat(24)
      + 'before the witness denied that ' + claim + ', according to the transcript.'};
  const checked = review(item.content_text, 0, 'disputed');
  const fact = checked.fact_check!;
  fact.claims[0].claim = claim;
  fact.claims[0].explanation = 'NASA records the lunar landing on July 20, 1969. ' +
    Array.from({length: 18}, (_, i) => `The fixture ledger describes project phase ${i + 1}.`).join(' ');
  fact.content_harm.findings[0].excerpt = 'The briefing began';
  await mockAPI(page);
  await page.route(`**/api/editorial/posts/${id}`, route => route.fulfill({json: {item, review: checked}}));
  await page.addInitScript(captureReceiptPaints);
  await page.goto(`/#post-${id}`);
  const download = page.waitForEvent('download');
  await page.getByRole('button', {name: 'Share as image'}).click();
  const exported = await download;
  await exported.saveAs(info.outputPath(exported.suggestedFilename()));
  const paints = await page.evaluate(() => (window as RecordedWindow).receiptPaints);
  const text = paints.map(row => row.text).join(' ').replace(/\s+/g, ' ');
  expect(text).toContain(`the witness denied that ${claim}`);
  expect(paints.filter(row => row.size === 34).map(row => row.text).join('')).toBe(item.content_text);
  const handle = paints.find(row => row.text.startsWith('@'))!;
  const date = paints.find(row => row.text === 'Nov 26, 2026')!;
  expect(handle.x + handle.width).toBeLessThan(date.x);
  expect(paints.map(row => row.text).join('')).toContain(originalUrl);
  expect(text).not.toContain('?ref=archive');
  const sourceIndex = paints.findIndex(row => row.text === 'Source · nasa.gov');
  expect(sourceIndex).toBeGreaterThan(0);
  expect(paints[sourceIndex + 1].text).toBe('Apollo 11 — NASA');
  expect(paints.filter(row => row.size === 27).map(row => row.text).join(' ')).toContain('The fixture ledger describes project phase 18.');
  expect(paints.map(row => row.text).join('')).toContain(`truthsorta.com/#post-${id}?review=overview`);
  expect(paints.every(row => row.x + row.width < row.canvasWidth && row.y + row.size + 20 <= row.canvasHeight)).toBeTruthy();
});

test('archive callbacks, weekly patterns and Hall tags use saved data', async ({page}) => {
  const stats = await mockAPI(page, {savedReads: true});
  const row = (index: number): RankingEntry => ({
    rank: index + 1, item: posts[index], parent: null, review: review(posts[index].content_text, posts[index].media_attachments.length, 'disputed'),
    factuality_points: 30, disputed_claims: 1, mixed_claims: 0, unverified_claims: 0, harmful_comments: 0, avatar_available: false,
  });
  await page.route('**/api/editorial', route => route.fulfill({json: editorial}));
  await page.route('**/api/editorial/posts/418', route => route.fulfill({json: {item: old, review: review(old.content_text)}}));
  await page.route('**/api/rankings', route => route.fulfill({json: {
    untruthful_posts: [row(0), row(1)], harmful_posts: [], commenters: [],
    coverage: {posts_reviewed: 2, posts_observed: 2, comments_observed: 0, comments_reviewed: 0, excluded_reviews: 0, harmful_commenters: 0},
    generated_at: '2026-11-26T12:00:00Z', scope: 'Saved reviews', methodology: {untruthful: '', harmful: '', commenters: ''},
  }}));
  await page.goto('/');
  const first = page.locator('#post-501');
  await expect(first.getByRole('link', {name: /Earlier claim with an opposing verdict/})).toHaveCount(0);
  await first.getByRole('button', {name: 'Review & sources'}).click();
  await page.getByRole('dialog').getByText('Review details', {exact: true}).click();
  const earlierLink = page.getByRole('dialog').getByRole('link', {name: /Earlier claim with an opposing verdict/});
  await expect(earlierLink).toContainText('The Apollo 11 landing took place in July 1969.');
  await earlierLink.click();
  await expect(page.getByRole('heading', {name: 'Archived post'})).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('#post-418').getByTestId('harm-meter')).toContainText('12/100');
  expect(stats.feedCalls).toBe(1);
  expect(stats.ids).not.toContain('418');
  await page.getByRole('link', {name: 'Weekly recap', exact: true}).filter({visible: true}).click();
  await expect(page.getByRole('region', {name: 'Trump’s post archive'})).toHaveCount(0);
  const terms = page.getByRole('region', {name: 'Political names and terms'});
  await expect(terms.getByText('9 archived posts with text', {exact: false})).toBeVisible();
  await expect(terms.getByRole('listitem').first()).toHaveText('biden6 mentions · 2 posts');
  await expect(terms.getByRole('listitem').nth(1)).toHaveText('dumocrats3 mentions · 1 post');
  await expect(page.getByText('10 archived posts · 3 reviewed · 2 scored')).toBeVisible();
  await expect(page.getByText('61.2')).toBeVisible();
  await page.getByText('2 earlier weeks with posts', {exact: true}).press('Enter');
  await expect(page.getByText('4 archived posts · 0 reviewed')).toBeVisible();
  await expect(page.getByText('0/100 average harm · Minimal', {exact: true})).toBeVisible();
  await expect(page.getByText('61.2/100 average harm · High', {exact: true})).toBeVisible();
  const emptyWeeks = page.locator('details').filter({has: page.getByText('5 weeks with no archived posts', {exact: true})});
  await expect(emptyWeeks.locator('time:visible')).toHaveCount(0);
  const toggle = emptyWeeks.locator('summary');
  await toggle.focus();
  await page.keyboard.press('Enter');
  await expect(emptyWeeks.locator('time:visible')).toHaveCount(5);
  await expect(emptyWeeks.locator('time[datetime="2026-11-02"]')).toHaveText(/Nov 2.+8, 2026/);
  await expect(emptyWeeks.locator('time[datetime="2026-10-05"]')).toHaveText(/Oct 5.+11, 2026/);
  await page.keyboard.press('Enter');
  await expect(emptyWeeks.locator('time:visible')).toHaveCount(0);
  await page.getByText('Weekly patterns').click();
  await expect(page.getByText('GREAT', {exact: false})).toBeVisible();
  await page.getByRole('link', {name: 'Hall of Claims', exact: true}).filter({visible: true}).click();
  await expect(page.getByTestId('ranked-card')).toHaveCount(2);
  await page.locator('summary').filter({hasText: /^Filter$/}).click();
  await page.getByRole('button', {name: 'Repeat Claim 1', exact: true}).click();
  await expect(page.getByTestId('ranked-card')).toHaveCount(1);
  await expect(page.getByTestId('ranked-card').getByLabel('Rank 1')).toBeVisible();
  await expect(page.getByTestId('ranked-card')).not.toContainText('Repeat Claim');
  await page.getByTestId('ranked-card').getByRole('button', {name: 'Review & sources'}).click();
  await page.getByRole('dialog').getByText('Review details', {exact: true}).click();
  await expect(page.getByRole('dialog').getByRole('list', {name: 'Editorial tags'}).getByText('Repeat Claim', {exact: true})).toBeVisible();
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
    if (filter === 'reviewed') return route.fulfill({json: {items: [{item: latestMedia, review: noClaim}, {item: serious, review: high}], next_cursor: null}});
    const item = cursor ? earlierClaim : olderClaim;
    return route.fulfill({json: {items: [{item, review: review(item.content_text)}], next_cursor: cursor ? null : olderClaim.id}});
  });

  await page.goto('/');
  await expect(page.getByRole('tab', {selected: true})).toHaveAccessibleDescription('Filter: With claims');
  await expect(page.locator('#post-418')).toBeVisible();
  await expect(page.locator('#post-500')).toHaveCount(0);
  await page.getByRole('button', {name: 'Load more posts'}).click();
  await expect(page.locator('#post-417')).toBeVisible();
  await expect(page.getByTestId('post-card')).toHaveCount(2);
  await selectFeedFilter(page, 'High harm');
  await expect(page.locator('#post-401').getByTestId('harm-meter')).toContainText('61/100');
  await expect(page.getByTestId('post-card')).toHaveCount(1);
  await selectFeedFilter(page, 'All reviewed');
  await expect(page.locator('#post-500')).toBeVisible();
  await expect(page.locator('#post-401')).toBeVisible();
  await expect(page.getByTestId('post-card')).toHaveCount(2);
  expect(stats.reviews).toHaveLength(0);
});

test('image claims stay filterable and bookmarked while transcripts are hidden', async ({page}) => {
  const photo = {...posts[0], content_text: 'The new aircraft', media_attachments: posts[1].media_attachments};
  const screenshot = {...posts[1], content_text: ''};
  const photographed = review(photo.content_text, 1, 'supported');
  photographed.has_scored_evidence = true;
  photographed.fact_check!.claims[0].claim = 'The photograph depicts a new aircraft.';
  photographed.has_post_claim = false;
  const quoted = review(screenshot.content_text, 1, 'supported');
  quoted.has_scored_evidence = true;
  quoted.fact_check!.claims[0].claim = 'The headline states that the bridge was closed for two years.';
  quoted.fact_check!.screenshot_transcripts = [
    {image_index: 0, speaker: '@reporter', text: 'The bridge was closed for two years. More on page 9.', uncertain: false},
  ];
  quoted.has_post_claim = true;
  await mockAPI(page, {savedReads: true, savedReviews: {'501': photographed, '500': quoted}});
  await page.route('**/api/feed?limit=10', route => route.fulfill({json: {posts: [photo, screenshot], next_cursor: null}}));

  await page.goto('/');
  await expect(page.locator('#post-500')).toBeVisible();
  await expect(page.locator('#post-501')).toHaveCount(0);
  await selectFeedFilter(page, 'All reviewed');
  await expect(page.locator('#post-501')).toBeVisible();
  await selectFeedFilter(page, 'With claims');
  await expect(page.locator('#post-501')).toHaveCount(0);
  const card = page.locator('#post-500');
  await expect(card.getByRole('img', {name: 'A clearly labeled layout-test illustration of mountains'})).toBeVisible();
  await expect(card.locator('.image-transcripts, .screenshot-transcript')).toHaveCount(0);
  await expect(card).not.toContainText('More on page 9.');
  await card.getByRole('button', {name: 'Bookmark post'}).click();
  await expect.poll(() => page.evaluate(() => {
    const bookmarks = JSON.parse(localStorage.getItem('truth-reader-bookmarks') || '{}');
    return bookmarks['500']?.review?.fact_check?.screenshot_transcripts;
  })).toEqual(quoted.fact_check!.screenshot_transcripts);
  await card.getByTestId('harm-meter').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByTestId('actual-truth')).toContainText(quoted.fact_check!.claims[0].claim);
  await dialog.getByText('Review details', {exact: true}).click();
  await expect(dialog.locator('.image-transcripts, .screenshot-transcript')).toHaveCount(0);
  await expect(dialog).not.toContainText(/screenshot transcript|More on page 9\.|@reporter/i);
});

test('screenshot text preserves speaker, uncertainty, and claim details', async ({page}) => {
  await enableReaderFeatures(page, {showImageTranscripts: true, showCommunityRatings: true});
  const imagePost = {...posts[1], content_text: ''};
  const result = review('', 1, 'disputed');
  result.has_post_claim = true;
  result.fact_check!.claims[0].claim = 'Jane Smith claims that the bridge reopened in July 2024.';
  result.fact_check!.screenshot_transcripts = [
    {image_index: 0, speaker: '@jane', text: 'The bridge reopened in July 2024.\nThe cost was [unclear].', uncertain: true},
    {image_index: 0, speaker: null, text: 'Contact https://example.com/meeting for the program.', uncertain: false},
  ];
  await mockAPI(page, {savedReads: true, savedReviews: {'500': result}});
  await page.route('**/api/feed?limit=10', route => route.fulfill({json: {posts: [imagePost], next_cursor: null}}));

  await page.goto('/');
  const card = page.getByTestId('post-card');
  await expect(card.getByRole('img', {name: 'A clearly labeled layout-test illustration of mountains'})).toBeVisible();
  const imageText = card.locator('details.image-transcripts');
  await expect(imageText).not.toHaveAttribute('open');
  await imageText.locator('summary').click();
  const transcript = card.getByRole('region', {name: 'Screenshot transcript · @jane'});
  await expect(transcript).toContainText('Some text is uncertain');
  await expect(transcript).toContainText('The cost was [unclear].');
  const unknown = card.getByRole('region', {name: 'Screenshot transcript · Speaker not visible'});
  await expect(unknown).toContainText('https://example.com/meeting');
  await expect(unknown.getByRole('link')).toHaveCount(0);
  await expect(transcript.getByTestId('passage-highlight')).toHaveCount(1);
  await transcript.getByTestId('passage-highlight').click();
  const passage = page.getByRole('dialog');
  await expect(passage.locator('.passage-attribution')).toHaveText('Screenshot transcript · @jane');
  await expect(passage.locator('.selected-passage > span')).toHaveText('The bridge reopened in July 2024.');
  await page.keyboard.press('Escape');

  await card.getByTestId('harm-meter').click();
  const claim = page.getByRole('dialog').locator('.claim-original');
  await expect(claim.locator('.quote-attribution')).toHaveText('Screenshot transcript · @jane');
  await expect(claim.locator('.claim-quote')).toHaveText('CLAIM: The bridge reopened in July 2024.');
  await page.getByRole('button', {name: 'Close review'}).click();
  await card.getByRole('group', {name: 'Community harm rating'}).getByRole('button', {name: 'Moderate'}).click();
  await expect(card.getByRole('button', {name: 'Moderate', exact: true})).toHaveAttribute('aria-pressed', 'true');
  await expect(transcript.getByTestId('passage-highlight')).toHaveCount(1);
  await expect(transcript).toContainText('The bridge reopened in July 2024.');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
});

test('an anonymous rating survives reload and one click moves the same vote', async ({page}) => {
  await enableReaderFeatures(page, {showCommunityRatings: true});
  const stats = await mockAPI(page, {savedReads: true});
  const card = page.locator('#post-501');
  const ratings = card.getByRole('group', {name: 'Community harm rating'});
  const high = ratings.getByRole('button', {name: 'High', exact: true});
  const none = ratings.getByRole('button', {name: 'None', exact: true});
  await page.goto('/');
  await expect(ratings).toHaveAccessibleDescription('No ratings yet');
  await expect(ratings.getByRole('button')).toHaveText(['None', 'Low', 'Moderate', 'High']);
  expect(stats.ratingSubmissions).toHaveLength(0);
  expect(stats.ratingLookups.flat()).toContain('501');
  expect(await page.evaluate(() => localStorage.getItem('truthsorta-rating-browser'))).toBeNull();
  await high.click();
  await expect(high).toHaveAttribute('aria-pressed', 'true');
  await expect(high).toHaveAccessibleDescription(/1 rating.*most severe/);
  await expect(ratings.getByText('1 community rating', {exact: true})).toBeVisible();
  await expect(high).toHaveText('High1');

  await page.reload();
  await expect(high).toHaveAttribute('aria-pressed', 'true');
  await none.press('Space');
  await expect(none).toBeFocused();
  await expect(none).toHaveAttribute('aria-pressed', 'true');
  await expect(high).toHaveText('High');
  await expect(ratings.getByText('1 community rating', {exact: true})).toBeVisible();
  await none.click();
  expect(stats.ratingSubmissions.map(vote => vote.level)).toEqual(['high', 'none']);
  expect(stats.ratingSubmissions[0].browser_id).toBe(stats.ratingSubmissions[1].browser_id);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
});

test('failed count lookups can retry, and a failed change preserves the confirmed community vote', async ({page}) => {
  await enableReaderFeatures(page, {showCommunityRatings: true});
  await mockAPI(page, {savedReads: true});
  let readsFail = true;
  await page.route('**/api/community/ratings/lookup', route => readsFail
    ? route.fulfill({status: 503, json: {detail: {code: 'cache_unavailable'}}}) : route.fallback());
  await page.goto('/');
  const group = page.locator('#post-501').getByRole('group', {name: 'Community harm rating'});
  await expect(group).toContainText('Ratings unavailable.');
  await expect(group.getByText('No ratings yet')).toHaveCount(0);
  readsFail = false;
  await group.getByRole('button', {name: 'Retry ratings'}).click();
  await expect(group).toHaveAccessibleDescription('No ratings yet');
  const low = group.getByRole('button', {name: 'Low'});
  await low.click();
  await expect(low).toHaveAttribute('aria-pressed', 'true');
  const failOneVote = '**/api/community/ratings/501';
  await page.route(failOneVote, route => route.fulfill({status: 503, json: {detail: {code: 'cache_unavailable'}}}), {times: 1});
  const high = group.getByRole('button', {name: 'High'});
  await high.click();
  await expect(group.getByRole('status')).toContainText('Couldn’t confirm your rating.');
  await expect(low).toHaveAttribute('aria-pressed', 'true');
  await expect(high).toHaveAttribute('aria-pressed', 'false');
  await high.click();
  await expect(high).toHaveAttribute('aria-pressed', 'true');
  await expect(group).toContainText('1 community rating');
  await expect(group).not.toContainText('Couldn’t confirm');
});

test('a vote can finish before the first count lookup without losing the saved selection', async ({page}) => {
  await enableReaderFeatures(page, {showCommunityRatings: true});
  const stats = await mockAPI(page, {savedReads: true});
  let finishLookup!: () => void;
  const gate = new Promise<void>(resolve => { finishLookup = resolve; });
  const lookupPath = '**/api/community/ratings/lookup';
  await page.route(lookupPath, async route => {
    const {item_ids} = route.request().postDataJSON() as {item_ids: string[]};
    await gate;
    const zero = {total: 0, counts: {none: 0, low: 0, moderate: 0, high: 0}, your_rating: null};
    return route.fulfill({json: {items: Object.fromEntries(item_ids.map(id => [id, zero]))}});
  });
  const started = page.waitForRequest(lookupPath);
  await page.goto('/');
  await started;
  const ratings = page.locator('#post-501').getByRole('group', {name: 'Community harm rating'});
  await expect(ratings.getByRole('button')).toHaveText(['None', 'Low', 'Moderate', 'High']);
  await expect(ratings).not.toContainText('Loading ratings');
  await ratings.getByRole('button', {name: 'High'}).click();
  await expect(ratings).toContainText('1 community rating');
  const finished = page.waitForResponse(lookupPath);
  finishLookup();
  await (await finished).finished();
  await expect(ratings.getByRole('button', {name: 'High'})).toHaveAttribute('aria-pressed', 'true');
  expect(stats.ratingSubmissions).toHaveLength(1);
});

test('a browser that blocks identity storage can read ratings and gets an actionable voting error', async ({page}) => {
  await enableReaderFeatures(page, {showCommunityRatings: true});
  const stats = await mockAPI(page, {savedReads: true});
  await page.addInitScript(() => {
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key, value) {
      if (key === 'truthsorta-rating-browser') throw new DOMException('Fixture blocks storage', 'SecurityError');
      return setItem.call(this, key, value);
    };
  });
  await page.goto('/');
  const ratings = page.locator('#post-501').getByRole('group', {name: 'Community harm rating'});
  await expect(ratings).toHaveAccessibleDescription('No ratings yet');
  await ratings.getByRole('button', {name: 'None'}).click();
  await expect(ratings.getByRole('status')).toHaveText('Allow browser storage to save your rating.');
  expect(stats.ratingSubmissions).toHaveLength(0);
});
