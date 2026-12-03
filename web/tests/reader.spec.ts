import { test, expect } from '@playwright/test';
import { mockAPI, posts, review } from './fixtures';

test('saved item lookup skips new reviews and shows matched evidence passages', async ({ page }) => {
  const stats = await mockAPI(page, {savedReads: true});
  await page.goto('/');
  await expect(page.getByText('2 reviewed posts')).toBeVisible();
  expect(stats.savedReads).toBe(2);
  expect(stats.reviews).toHaveLength(0);
  await page.getByTestId('harm-meter').first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByText('Evidence passages', {exact: true}).click();
  await expect(dialog.getByText('The lunar landing took place on July 20, 1969.', {exact: true})).toBeVisible();
  await dialog.getByText('Review tools', {exact: true}).click();
  await expect(dialog.getByText('nvidia/nemotron-3.5-super-vl:free', {exact: true})).toBeVisible();
  await noOverflow(page);
});

test('Christian teaching shows a qualitative reading, linked Scripture and an application', async ({page}) => {
  const compared = review(posts[0].content_text);
  const verse = 'https://www.biblegateway.com/passage/?search=Luke+6%3A27-28&version=NRSVUE';
  compared.christlike = {verdict: 'mixed', rubric_version: 'christian-alignment-v3', signals: [
    {trait: 'mercy', behavior: 'Calling for retaliation', direction: 'clashes', excerpt: 'We should take revenge.',
      source: 'text', scripture: {reference: 'Luke 6:27–28', url: verse, teaching: 'Jesus calls for kindness toward enemies.'},
      application: 'Seek accountability while refusing retaliation.'},
    {trait: 'humility', behavior: 'Giving specific thanks', direction: 'supports',
      excerpt: 'Thank you to the volunteers for bringing food.',
      source: 'text', scripture: {reference: '1 Thessalonians 5:18', url: 'https://bible.usccb.org/bible/1thessalonians/5',
        teaching: 'Paul urges his readers to give thanks in all circumstances.'},
      application: 'The writer gives credit to the volunteers for bringing food.'},
    ...['The election was postponed.', 'The Nasdaq fell 20%.', 'Apollo 11 landed in 1970.'].map((excerpt, index) => ({
      trait: 'truthful_speech' as const, behavior: 'An assertion contradicted by evidence', direction: 'clashes' as const, excerpt,
      source: 'reviewed_claim' as const, scripture: {reference: 'Ephesians 4:25',
        url: index === 2 ? 'https://ebible.org/eng-web/EPH04.htm#V25' : 'https://bible.usccb.org/bible/ephesians/4',
        teaching: index === 2 ? 'Put away falsehood.' : 'Paul calls for truthful speech.'},
      application: ['The county held the election as scheduled.', 'The benchmark fell 10.9% in the stated period.', 'NASA records the lunar landing in 1969.'][index],
      fact_source_url: index === 2 ? 'https://www.nasa.gov/mission/apollo-11/' : 'https://example.com/evidence',
    })),
  ]};
  const unclear = review(posts[1].content_text, 1);
  unclear.christlike = {verdict: 'unclear', rubric_version: 'christian-alignment-v2', signals: []};
  await mockAPI(page, {savedReads: true, savedReviews: {'501': compared, '500': unclear}});
  await page.goto('/');
  await expect(page.getByText('2 reviewed posts')).toBeVisible();
  const first = page.getByTestId('post-card').first();
  const teaching = first.getByTestId('ranked-teaching');
  await expect(teaching.getByRole('heading', {name: 'White Jesus says'})).toBeVisible();
  await expect(teaching.locator('q')).toHaveText('love your enemies, do good to those who hate you');
  const noComparison = page.getByTestId('post-card').nth(1).getByTestId('ranked-teaching');
  await expect(noComparison).toContainText('No clear comparison');
  await first.getByTestId('harm-meter').click();
  const comparison = page.getByRole('dialog').getByTestId('christian-alignment');
  await expect(comparison.locator('summary')).toContainText('Mixed');
  await expect(comparison.locator('summary [lang="la"]')).toHaveText('Mixtum');
  await expect(comparison.locator('summary q')).toHaveText('love your enemies, do good to those who hate you');
  await expect(comparison.locator('summary')).not.toContainText('/100');
  const scripture = comparison.getByRole('link', {name: 'Luke 6:27–28'});
  await expect(scripture).not.toBeVisible();
  await comparison.locator('summary').focus();
  await page.keyboard.press('Enter');
  await expect(scripture).toBeVisible();
  await expect(scripture).toHaveAttribute('href', 'https://ebible.org/eng-web/LUK06.htm#V27');
  await expect(comparison.locator('.christian-verse-text').first().locator('p')).toHaveCount(2);
  await expect(comparison.locator('.christian-verse-text').first()).toContainText('pray for those who mistreat you.');
  await expect(comparison.getByText('We should take revenge.', {exact: true})).toBeVisible();
  await expect(comparison.getByText('Seek accountability while refusing retaliation.', {exact: true})).toBeVisible();
  await expect(comparison.getByRole('link', {name: '1 Thessalonians 5:18'})).toBeVisible();
  await expect(comparison.getByRole('link', {name: 'Ephesians 4:25'})).toHaveCount(1);
  const shared = comparison.locator('.christian-evidence').filter({hasText: 'The county held the election as scheduled.'});
  await expect(shared.getByText('The benchmark fell 10.9% in the stated period.')).toBeVisible();
  await expect(shared.getByRole('list', {name: 'Reviewed assertions'}).getByRole('listitem')).toHaveCount(2);
  await expect(shared.getByRole('link')).toHaveAttribute('href', 'https://example.com/evidence');
  const mission = comparison.locator('.christian-evidence').filter({hasText: 'NASA records the lunar landing in 1969.'});
  await expect(mission.getByText('Apollo 11 landed in 1970.')).toBeVisible();
  await expect(mission.getByRole('link')).toHaveAttribute('href', 'https://www.nasa.gov/mission/apollo-11/');
  await noOverflow(page);
});

test('interrupted research stays hidden until it reaches a supported or inconclusive outcome', async ({ page }) => {
  const result = review(posts[0].content_text, 0, 'disputed');
  const fact = result.fact_check!;
  fact.claims.push({ claim: 'A separate unresolved claim.', verdict: 'unverifiable',
    explanation: 'The first search found no decisive record.', source_urls: [] });
  fact.claim_research = [
    { claim_index: 0, status: 'concluded', query: 'Apollo landing date official records', sources_reviewed: 2 },
    { claim_index: 1, status: 'incomplete', query: 'Follow-up public records', sources_reviewed: 0 },
  ];
  await mockAPI(page, { savedReads: true, savedReviews: { '501': result } });
  await page.goto('/');
  await expect(page.getByText('1 reviewed post')).toBeVisible();
  await expect(page.locator('#post-501')).toHaveCount(0);
  await expect(page.getByText('Research incomplete', {exact: true})).toHaveCount(0);
  fact.claim_research[1].status = 'inconclusive';
  await page.getByRole('button', {name: 'Refresh feed'}).click();
  await expect(page.getByText('2 reviewed posts')).toBeVisible();
  await page.getByTestId('harm-meter').first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('Contradicted by sources', {exact: true})).toBeVisible();
  await expect(dialog.getByText('Evidence inconclusive', {exact: true})).toBeVisible();
  const claim = dialog.locator('.claim').nth(1);
  await claim.getByText('Why this verdict', {exact: true}).click();
  await expect(claim.getByText(/The available sources did not settle the claim.*Follow-up public records/)).toBeVisible();
  await noOverflow(page);
});

test('unavailable reviews never appear as scored Home cards', async ({ page }) => {
  const stats = await mockAPI(page, {quota: true});
  await page.goto('/');
  await expect.poll(() => stats.ids.length).toBe(2);
  await expect(page.getByRole('heading', {name: 'No completed reviews to show'})).toBeVisible();
  await expect(page.getByTestId('post-card')).toHaveCount(0);
  expect(stats.ids.sort()).toEqual(['500', '501']);
  await noOverflow(page);
});

test('only scored cards appear during OpenAI cooldown and failed requests resume in place', async ({ page }) => {
  const options = { quotaWaiting: true };
  const stats = await mockAPI(page, options);
  await page.clock.install();
  await page.goto('/');
  await expect(page.getByText('1 reviewed post')).toBeVisible();
  await expect(page.getByTestId('post-card')).toHaveCount(1);
  await expect(page.locator('#post-501')).toHaveCount(0);
  await expect(page.locator('#post-500')).toBeVisible();
  const polls = stats.pollCalls;
  await page.clock.fastForward(30_000);
  expect(stats.pollCalls).toBe(polls);
  options.quotaWaiting = false;
  await page.clock.fastForward(31_000);
  await expect(page.getByText('2 reviewed posts')).toBeVisible();
  await expect(page.getByTestId('post-card')).toHaveCount(2);
  expect(stats.batchCalls).toBe(1);
  expect(stats.pollCalls).toBe(polls + 1);
  await noOverflow(page);
});

test('saved regrade preserves evidence, exposes authority, and never requests fresh analysis', async ({ page }) => {
  const options = { verdict: 'disputed' as const, failRegrade: false };
  const stats = await mockAPI(page, options);
  await page.goto('/');
  await expect(page.getByText('2 reviewed posts')).toBeVisible();
  await page.getByRole('button', { name: 'About the scores', exact: true }).click();
  await page.getByRole('dialog').getByText('Saved reviews', {exact: true}).click();
  await page.getByRole('button', { name: 'Regrade saved scores', exact: true }).click();
  await expect.poll(() => stats.regradeCalls).toBe(2);
  await expect(page.getByText('2 reviewed posts')).toBeVisible();
  await page.getByTestId('harm-meter').first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByText('Score calculation', {exact: true}).click();
  await expect(dialog.getByText('Speaker context:', { exact: true })).toBeVisible();
  await expect(dialog.getByRole('link', { name: 'Role reference' })).toBeVisible();
  await expect(dialog.getByText('Original source-check date retained below.', { exact: false })).toBeVisible();
  options.failRegrade = true;
  await page.getByText('Review tools', {exact: true}).click();
  await page.getByRole('button', { name: 'Regrade saved score', exact: true }).click();
  await expect(dialog.getByRole('button', {name: 'Regrade saved score'})).toBeEnabled();
  await expect(dialog.locator('.detail-score')).toContainText('63');
  await expect(dialog.getByRole('link', { name: 'Apollo 11 — NASA' }).first()).toBeVisible();
  expect(stats.freshCalls).toBe(0);
  await noOverflow(page);
});

test('unresolved factual risk shows the reading and keeps the zero out of the headline', async ({ page }, info) => {
  await mockAPI(page, { unverified: true });
  await page.goto('/');
  await expect(page.getByText('2 reviewed posts')).toBeVisible();
  const meter = page.getByTestId('harm-meter').first();
  await expect(meter).toHaveText('Assessment limits');
  await expect(meter).not.toContainText('0/100');
  await meter.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Assessment limits' })).toBeVisible();
  await expect(dialog.locator('.detail-score')).toHaveCount(0);
  await dialog.getByText('What was assessed', {exact: true}).click();
  await expect(dialog.getByText('Evidence gap · Risk unresolved.', {exact: true})).toBeVisible();
  await dialog.locator('.evidence-gap').scrollIntoViewIfNeeded();
  await page.screenshot({path: info.outputPath('unresolved-risk.png')});
  await noOverflow(page);
});

async function noOverflow(page: import('@playwright/test').Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
}

test('a temporary polling outage recovers without resubmitting reviews', async ({ page }) => {
  const stats = await mockAPI(page, {lookupFailures: 1});
  await page.goto('/');
  await expect(page.getByRole('heading', {name: 'No completed reviews to show'})).toBeVisible();
  await expect(page.getByTestId('post-card')).toHaveCount(0);
  await expect(page.getByText('2 reviewed posts')).toBeVisible();
  expect(stats.batchCalls).toBe(1);
  expect(stats.reviews).toHaveLength(2);
});

test('scheduled recovery is visible and completes without clicking retry', async ({ page }) => {
  const stats = await mockAPI(page, {retrying: true, delay: 2000});
  await page.goto('/');
  await expect(page.getByRole('heading', {name: 'No completed reviews to show'})).toBeVisible();
  await expect(page.getByTestId('post-card')).toHaveCount(0);
  await expect(page.getByText('2 reviewed posts')).toBeVisible();
  await expect(page.getByTestId('post-card')).toHaveCount(2);
  expect(stats.batchCalls).toBe(1);
  await noOverflow(page);
});

test('a bookmark shows only when a completed review can be loaded', async ({ page }) => {
  const options = {failReviews: true};
  const stats = await mockAPI(page, options);
  await page.addInitScript(post => localStorage.setItem('truth-reader-bookmarks', JSON.stringify({[post.id]: post})), posts[0]);
  await page.goto('/#saved');
  await expect.poll(() => stats.reviews.length).toBe(1);
  await expect.poll(() => stats.active).toBe(0);
  await expect(page.getByTestId('post-card')).toHaveCount(0);
  options.failReviews = false;
  await page.reload();
  await expect(page.getByTestId('post-card')).toHaveCount(1);
  expect(stats.batchCalls).toBe(2);
  expect(stats.freshCalls).toBe(0);
});

test('feed, pagination, search and saved posts', async ({ page }, info) => {
  const stats = await mockAPI(page);
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto('/');
  await expect(page.getByTestId('post-card')).toHaveCount(2);
  await expect(page.getByText('2 reviewed posts')).toBeVisible();
  await page.screenshot({ path: info.outputPath('feed.png'), fullPage: true });
  await noOverflow(page);
  await page.getByRole('button', {name: 'Reviewed', exact: true}).click();
  await page.getByRole('button', { name: 'Load more posts' }).click();
  await expect(page.getByTestId('post-card')).toHaveCount(3);
  await page.getByRole('searchbox', { name: 'Search loaded posts' }).fill('inspiring');
  await expect(page.getByTestId('post-card')).toHaveCount(1);
  await page.getByRole('button', { name: 'Bookmark post', exact: true }).click();
  await page.getByRole('link', { name: 'Bookmarks', exact: true }).filter({ visible: true }).click();
  await expect(page.getByRole('heading', { name: 'Bookmarks', exact: true })).toBeVisible();
  await expect(page.getByTestId('post-card')).toHaveCount(1);
  await page.reload();
  await page.getByRole('link', { name: /Bookmarks/ }).filter({ visible: true }).first().click();
  await expect(page.getByTestId('post-card')).toHaveCount(1);
  expect(stats.maxActive).toBeLessThanOrEqual(2);
  expect(errors).toEqual([]);
});

test('keyboard readers can skip navigation, change post types and clear their search', async ({page}) => {
  await mockAPI(page, { savedReads: true });
  await page.goto('/#saved');
  const main = page.getByRole('main');
  const skip = page.getByRole('link', { name: 'Skip to main content' });
  await skip.focus();
  await skip.press('Enter');
  await expect(main).toBeFocused();
  await expect(page).toHaveURL(/#saved$/);

  const home = page.getByRole('link', { name: 'Home', exact: true });
  await expect(home).toHaveAttribute('href', '#home');
  await home.focus();
  await home.press('Enter');
  await expect(page).toHaveURL(/#home$/);
  await expect(home).toHaveAttribute('aria-current', 'page');
  await expect(main).toBeFocused();

  const postsTab = page.getByRole('tab', { name: 'Posts' });
  const mediaTab = page.getByRole('tab', { name: 'Media' });
  await postsTab.focus();
  await postsTab.press('ArrowRight');
  await expect(mediaTab).toBeFocused();
  await expect(mediaTab).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('tabpanel', { name: 'Media' })).toBeVisible();
  await mediaTab.press('Home');
  await expect(postsTab).toBeFocused();
  await expect(mediaTab).toHaveAttribute('tabindex', '-1');

  await page.keyboard.press('/');
  const search = page.getByRole('searchbox', { name: 'Search loaded posts' });
  await expect(search).toBeFocused();
  await search.fill('Apollo');
  await page.getByRole('button', { name: 'Clear search' }).press('Enter');
  await expect(search).toBeFocused();
  await expect(search).toHaveValue('');
});

test('all hundred comments get a queued review and details work', async ({ page }, info) => {
  const stats = await mockAPI(page);
  await page.goto('/');
  await expect(page.getByText('2 reviewed posts')).toBeVisible();
  const post = page.getByTestId('post-card').first();
  await post.getByRole('button', { name: 'Show first 100 comments' }).click();
  await expect(page.getByTestId('comment')).toHaveCount(10);
  await expect(post.locator('.thread-heading h3 span')).toHaveText('100');
  expect(stats.reviews.filter(t => t.includes('Comment '))).toHaveLength(100);
  expect(new Set(stats.reviews).size).toBe(stats.reviews.length);
  expect(stats.maxActive).toBe(2);
  const meter = page.getByTestId('comment').first().getByTestId('harm-meter');
  if (info.project.name === 'mobile') await meter.tap(); else await meter.click();
  await expect(page.getByRole('dialog')).toBeVisible();
  const lead = page.getByRole('dialog').getByRole('region', {name: 'Review at a glance'});
  await expect(lead).toContainText('This fixture represents targeted abusive language.');
  await expect(lead.locator('blockquote')).toContainText('Comment ');
  await noOverflow(page);
  await page.screenshot({ path: info.outputPath('comment-review.png') });
  await page.getByRole('button', { name: 'Close review' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(meter).toBeFocused();
  await page.getByRole('button', { name: 'Show 20 more comments' }).click();
  await expect(page.getByTestId('comment')).toHaveCount(30);
  await page.getByRole('button', { name: 'Collapse comments' }).click();
  await expect(post.getByRole('button', { name: 'Show first 100 comments' })).toBeFocused();
  await post.getByRole('button', { name: 'Show first 100 comments' }).click();
  expect(stats.commentCalls).toBe(1);
  expect(stats.reviews).toHaveLength(102);
  expect(stats.batchCalls).toBe(2);
  expect(stats.pollCalls).toBeGreaterThan(0);
});

test('cached assessment appears while a different review is still pending', async ({ page }) => {
  const stats = await mockAPI(page, {savedFirstOnly: true, delay: 3000});
  await page.goto('/');
  await expect(page.getByText('1 reviewed post')).toBeVisible();
  const first = page.getByTestId('post-card').first();
  await expect(first.getByText('Supported', {exact: true})).toBeVisible();
  await expect(page.getByTestId('post-card')).toHaveCount(1);
  await expect(page.locator('#post-500')).toHaveCount(0);
  expect(stats.reviews).toHaveLength(1);
  expect(stats.batchCalls).toBe(1);
  await noOverflow(page);
});

test('hover, keyboard, focus and cited sources', async ({ page }, info) => {
  await mockAPI(page);
  await page.goto('/');
  await expect(page.getByText('2 reviewed posts')).toBeVisible();
  const meter = page.getByTestId('post-card').first().getByTestId('harm-meter');
  if (info.project.name === 'desktop') {
    const tooltip = page.getByRole('tooltip');
    await meter.hover();
    await expect(tooltip).toBeVisible();
    await expect(meter).toHaveAttribute('aria-describedby', await tooltip.getAttribute('id') as string);
    await tooltip.hover();
    await page.screenshot({ path: info.outputPath('hover.png') });
    await page.keyboard.press('Escape');
    await expect(tooltip).toHaveCount(0);
  }
  await meter.focus(); await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog');
  await expect(dialog).toHaveAccessibleName('Post review · @realDonaldTrump');
  await expect(dialog.locator('.sources')).not.toHaveAttribute('open');
  const close = dialog.getByRole('button', { name: 'Close review' });
  await expect(close).toBeFocused();
  await close.press('Shift+Tab');
  await expect(dialog.locator('.review-tools > summary')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(close).toBeFocused();
  await expect(dialog.getByRole('link', { name: 'Apollo 11 — NASA' }).first()).toHaveAttribute('href', 'https://www.nasa.gov/mission/apollo-11/');
  await expect(dialog.getByText(/Checked Nov/)).toBeVisible();
  for (let i = 0; i < 8; i++) { await page.keyboard.press('Tab'); expect(await page.evaluate(() => !!document.activeElement?.closest('dialog'))).toBeTruthy(); }
  await page.screenshot({ path: info.outputPath('sources.png') });
  await dialog.getByRole('button', { name: /Claims and sources/ }).press('Enter');
  await expect(dialog.getByRole('region', { name: 'Detailed fact check' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(dialog.locator('#review-facts').locator('summary, button, a').first()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0); await expect(meter).toBeFocused();
  await noOverflow(page);
});

test('partial source coverage stays explicit while failed comment reviews are hidden', async ({ page }) => {
  const options = {partial: true, failReviews: false};
  const stats = await mockAPI(page, options);
  await page.goto('/');
  await expect(page.getByText('2 reviewed posts')).toBeVisible();
  const textPost = page.locator(`#post-${posts[0].id}`);
  options.failReviews = true;
  await textPost.getByRole('button', { name: 'Show first 100 comments' }).click();
  await expect(page.getByText(/Only part of this thread is available/)).toBeVisible();
  await expect.poll(() => stats.reviews.filter(text => text.includes('Comment ')).length).toBe(2);
  await expect.poll(() => stats.active).toBe(0);
  await expect(page.getByTestId('comment')).toHaveCount(0);
  await expect(page.getByText('No reviewed comments with identified harm.')).toBeVisible();
  await expect(page.getByRole('button', {name: 'Retry unavailable reviews'})).toHaveCount(0);
});

test('API outage never becomes a sample feed', async ({ page }) => {
  await mockAPI(page, { failFeed: true });
  await page.goto('/');
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByTestId('post-card')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Try again' })).toBeEnabled();
});

test('failed recheck retains the previous cited review', async ({ page }) => {
  const options = { failReviews: false, verdict: 'disputed' as const };
  await mockAPI(page, options);
  await page.goto('/');
  await expect(page.getByText('2 reviewed posts')).toBeVisible();
  await page.getByTestId('harm-meter').first().click();
  options.failReviews = true;
  await page.getByText('Review tools', {exact: true}).click();
  await page.getByRole('button', { name: 'Recheck sources' }).click();
  await expect(page.getByRole('button', {name: 'Recheck sources'})).toBeEnabled();
  await expect(page.getByRole('dialog').getByRole('link', { name: 'Apollo 11 — NASA' }).first()).toBeVisible();
  await expect(page.getByRole('dialog').locator('.score-formula')).toHaveAttribute('aria-label', 'Content 12, plus factuality 30, plus authority 21, equals combined harm 63');
  await expect(page.getByRole('dialog').locator('.detail-score')).toContainText('63');
});

test('factuality changes post, image and comment meters with a cited breakdown', async ({ page }, info) => {
  await mockAPI(page, { verdict: 'disputed' });
  await page.goto('/');
  await expect(page.getByText('2 reviewed posts')).toBeVisible();
  const post = page.getByTestId('post-card').first();
  const meter = post.getByTestId('harm-meter');
  await expect(meter).toHaveAttribute('aria-label', /Combined harm, High harm, 63 out of 100/);
  await expect(page.getByTestId('post-card').nth(1).getByTestId('harm-meter')).toContainText('63');
  if (info.project.name === 'desktop') {
    await meter.hover();
    const tooltip = page.getByRole('tooltip');
    await expect(tooltip).toContainText('63/100');
    await expect(tooltip.getByText('Disputed', {exact: true})).toBeVisible();
    await expect(tooltip.locator('.score-formula')).toHaveCount(0);
    const bounds = await tooltip.boundingBox();
    expect(bounds!.y).toBeGreaterThanOrEqual(0);
    expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(page.viewportSize()!.height);
    await page.screenshot({ path: info.outputPath('factuality-hover.png') });
  }
  if (info.project.name === 'mobile') await meter.tap(); else await meter.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('.score-formula')).toHaveAttribute('aria-label', 'Content 12, plus factuality 30, plus authority 21, equals combined harm 63');
  await dialog.locator('.claim-assessment summary').first().click();
  await expect(dialog.getByText('Used in the factuality adjustment')).toBeVisible();
  await expect(dialog.getByRole('link', { name: 'Apollo 11 — NASA' }).first()).toBeVisible();
  await dialog.getByText('Score calculation', {exact: true}).click();
  await dialog.locator('.harm-breakdown').scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('factuality-detail.png') });
  await noOverflow(page);
  await page.getByRole('button', { name: 'Close review' }).click();
  await post.getByRole('button', { name: 'Show first 100 comments' }).click();
  await expect(post.locator('.thread-heading h3 span')).toHaveText('100');
  await expect(page.getByTestId('comment').first().getByTestId('harm-meter')).toHaveAttribute('aria-label', /Combined harm, Moderate harm, 42 out of 100/);
});

test('refresh updates the total and evidence together', async ({ page }) => {
  const options: { verdict: 'disputed' | 'mixed' } = { verdict: 'disputed' };
  await mockAPI(page, options);
  await page.goto('/');
  await expect(page.getByText('2 reviewed posts')).toBeVisible();
  await page.getByTestId('harm-meter').first().click();
  options.verdict = 'mixed';
  await page.getByText('Review tools', {exact: true}).click();
  await page.getByRole('button', { name: 'Recheck sources' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('.score-formula')).toHaveAttribute('aria-label', 'Content 12, plus factuality 20, plus authority 16, equals combined harm 48');
  await expect(dialog.locator('.detail-score')).toContainText('48');
  await expect(dialog.locator('.claim-verdict')).toHaveText('Mixed evidence');
});

test('pending comments stay hidden until harm is identified', async ({ page }) => {
  const options = { delay: 10, partial: true };
  await mockAPI(page, options);
  await page.goto('/');
  await expect(page.getByText('2 reviewed posts')).toBeVisible();
  options.delay = 2500;
  await page.getByRole('button', { name: 'Show first 100 comments' }).first().click();
  await expect(page.getByText('Awaiting 2 reviews.')).toBeVisible();
  await expect(page.getByTestId('comment')).toHaveCount(0);
  await expect(page.getByTestId('comment')).toHaveCount(2);
});

test('routine, benign, uncertain and failed comments are excluded with honest counts', async ({ page }, info) => {
  const stats = await mockAPI(page, { mixedComments: true });
  await page.goto('/');
  await expect(page.getByText('2 reviewed posts')).toBeVisible();
  await page.getByRole('button', { name: 'Show first 100 comments' }).first().click();
  await page.getByText('First 100 replies · Highest harm first').click();
  await expect(page.getByText('6 retrieved · 2 routine replies skipped · 2 without identified harm')).toBeVisible();
  await expect(page.getByTestId('comment')).toHaveCount(1);
  await expect(page.getByTestId('comment')).toContainText('Harmful targeted campaign');
  expect(stats.reviews).not.toContain('Thank you, sir!');
  expect(stats.reviews).not.toContain('#MAGA 🇺🇸');
  await expect(page.getByRole('button', { name: 'Retry unavailable reviews' })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('filtered-comments.png'), fullPage: true });
  await page.getByTestId('comment').getByTestId('harm-meter').click();
  const findings = page.getByRole('region', { name: 'Contextual harm findings' });
  await expect(findings.locator('.finding-card').first()).not.toBeVisible();
  await findings.getByText('Harm findings', {exact: false}).click();
  await expect(findings.getByText('harassment campaign', { exact: true })).toBeVisible();
  await expect(findings.getByText('The passage calls for people to take part in harassment.')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Review limitations' })).toBeVisible();
  await findings.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('contextual-findings.png') });
  await noOverflow(page);
});

test('completed high-harm image reply appears before an older lower-harm text reply', async ({page}) => {
  const imageReview = review('', 1, 'opinion');
  imageReview.harm = {...imageReview.harm!, score: 62, level: 'high', ordinal: 3};
  imageReview.fact_check!.summary = 'A racialized caricature and degrading captions target Black women.';
  imageReview.fact_check!.content_harm.findings[0] = {
    ...imageReview.fact_check!.content_harm.findings[0], evidence_from: 'image',
    target: 'Black women', excerpt: 'The caricature and embedded stereotype.', explanation: imageReview.fact_check!.summary,
  };
  const stats = await mockAPI(page, {imageReply: true, savedReads: true, savedReviews: {'801': imageReview}});
  await page.goto('/');
  await page.getByRole('button', {name: 'Show first 100 comments'}).first().click();
  await expect(page.getByText('First 100 replies · Highest harm first')).toBeVisible();
  const comments = page.getByTestId('comment');
  await expect(comments).toHaveCount(2);
  await expect(comments.first()).toContainText('@reader2');
  await expect(comments.first().getByRole('link', {name: 'Open full-size image'})).toBeVisible();
  const notes = comments.first().locator('.rank-comment-review');
  await expect(notes.locator('.rank-targets')).toHaveText('Targets Black women');
  await expect(notes.locator('.card-reading')).toContainText('Framing in the attachment A racialized caricature and degrading captions target Black women.');
  await expect(notes).toContainText('The caricature and embedded stereotype.');
  await expect(comments.nth(1)).toContainText('@reader1');
  expect(stats.reviews).toHaveLength(0);
});
