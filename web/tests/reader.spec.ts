import { test, expect } from '@playwright/test';
import { mockAPI, posts, review } from './fixtures';

test('saved item lookup skips new reviews and shows matched evidence passages', async ({ page }) => {
  const stats = await mockAPI(page, {savedReads: true});
  await page.goto('/');
  await expect(page.getByText('2 of 2 posts reviewed')).toBeVisible();
  expect(stats.savedReads).toBe(2);
  expect(stats.reviews).toHaveLength(0);
  await page.getByTestId('harm-meter').first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByText('Evidence passages', {exact: true}).click();
  await expect(dialog.getByText('The lunar landing took place on July 20, 1969.', {exact: true})).toBeVisible();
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
    ...['The election was postponed.', 'The Nasdaq fell 20%.'].map((excerpt, index) => ({
      trait: 'truthful_speech' as const, behavior: 'An assertion contradicted by evidence', direction: 'clashes' as const, excerpt,
      source: 'reviewed_claim' as const, scripture: {reference: 'Ephesians 4:25',
        url: 'https://bible.usccb.org/bible/ephesians/4', teaching: 'Paul calls for truthful speech.'},
      application: index ? 'The benchmark fell 10.9% in the stated period.' : 'The county held the election as scheduled.',
      fact_source_url: 'https://example.com/evidence',
    })),
  ]};
  const unclear = review(posts[1].content_text, 1);
  unclear.christlike = {verdict: 'unclear', rubric_version: 'christian-alignment-v2', signals: []};
  await mockAPI(page, {savedReads: true, savedReviews: {'501': compared, '500': unclear}});
  await page.goto('/');
  await expect(page.getByText('2 of 2 posts reviewed')).toBeVisible();
  const comparison = page.getByTestId('post-card').first().getByTestId('christian-alignment');
  await expect(comparison.locator('summary')).toContainText('Mixed');
  await expect(comparison.locator('summary')).not.toContainText('/100');
  const scripture = comparison.getByRole('link', {name: 'Luke 6:27–28'});
  await expect(scripture).not.toBeVisible();
  await comparison.locator('summary').focus();
  await page.keyboard.press('Enter');
  await expect(scripture).toBeVisible();
  await expect(scripture).toHaveAttribute('href', verse);
  await expect(comparison.getByText('We should take revenge.', {exact: true})).toBeVisible();
  await expect(comparison.getByText('Seek accountability while refusing retaliation.', {exact: true})).toBeVisible();
  await expect(comparison.getByRole('link', {name: '1 Thessalonians 5:18'})).toBeVisible();
  await expect(comparison.getByRole('link', {name: 'Ephesians 4:25'})).toHaveCount(2);
  await expect(comparison.getByText('The benchmark fell 10.9% in the stated period.')).toBeVisible();
  await expect(comparison.getByRole('link', {name: 'Evidence from the fact check'})).toHaveCount(2);
  await expect(page.getByTestId('post-card').nth(1).getByTestId('christian-alignment').locator('summary')).toContainText('No clear comparison');
  await page.getByTestId('harm-meter').first().click();
  await expect(page.getByRole('dialog').getByTestId('christian-alignment')).toBeVisible();
  await noOverflow(page);
});

test('claim research separates contradiction from an interrupted search', async ({ page }) => {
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
  await expect(page.getByText('2 of 2 posts reviewed')).toBeVisible();
  await page.getByTestId('harm-meter').first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('Contradicted by sources', {exact: true})).toBeVisible();
  await expect(dialog.getByText('Research incomplete', {exact: true})).toBeVisible();
  const claim = dialog.locator('.claim').nth(1);
  await claim.getByText('Why this verdict', {exact: true}).click();
  await expect(claim.getByText(/The follow-up check could not be completed.*Follow-up public records/)).toBeVisible();
  await noOverflow(page);
});

test('unavailable reviews never appear as scored Home cards', async ({ page }) => {
  const stats = await mockAPI(page, {quota: true});
  await page.goto('/');
  await expect.poll(() => stats.ids.length).toBe(2);
  await expect(page.getByRole('heading', {name: 'No scored posts available'})).toBeVisible();
  await expect(page.getByTestId('post-card')).toHaveCount(0);
  expect(stats.ids.sort()).toEqual(['500', '501']);
  await noOverflow(page);
});

test('only scored cards appear during OpenAI cooldown and failed requests resume in place', async ({ page }) => {
  const options = { quotaWaiting: true };
  const stats = await mockAPI(page, options);
  await page.clock.install();
  await page.goto('/');
  await expect(page.getByText('1 of 2 posts reviewed')).toBeVisible();
  await expect(page.getByTestId('post-card')).toHaveCount(1);
  await expect(page.locator('#post-501')).toHaveCount(0);
  await expect(page.locator('#post-500')).toBeVisible();
  const polls = stats.pollCalls;
  await page.clock.fastForward(30_000);
  expect(stats.pollCalls).toBe(polls);
  options.quotaWaiting = false;
  await page.clock.fastForward(31_000);
  await expect(page.getByText('2 of 2 posts reviewed')).toBeVisible();
  await expect(page.getByTestId('post-card')).toHaveCount(2);
  expect(stats.batchCalls).toBe(1);
  expect(stats.pollCalls).toBe(polls + 1);
  await noOverflow(page);
});

test('saved regrade preserves evidence, exposes authority, and never requests fresh analysis', async ({ page }) => {
  const options = { verdict: 'disputed' as const, failRegrade: false };
  const stats = await mockAPI(page, options);
  await page.goto('/');
  await expect(page.getByText('2 of 2 posts reviewed')).toBeVisible();
  await page.getByRole('button', { name: 'How this feed works', exact: true }).click();
  await page.getByRole('button', { name: 'Regrade saved scores', exact: true }).click();
  await expect.poll(() => stats.regradeCalls).toBe(2);
  await expect(page.getByText('2 of 2 posts reviewed')).toBeVisible();
  await page.getByTestId('harm-meter').first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByText('Score calculation', {exact: true}).click();
  await expect(dialog.getByText('Speaker context:', { exact: true })).toBeVisible();
  await expect(dialog.getByRole('link', { name: 'Role reference' })).toBeVisible();
  await expect(dialog.getByText('Original source-check date retained below.', { exact: false })).toBeVisible();
  options.failRegrade = true;
  await page.getByRole('button', { name: 'Regrade saved score', exact: true }).click();
  await expect(dialog.getByText('The score could not be recalculated, so the previous saved review is shown.')).toBeVisible();
  await expect(dialog.locator('.detail-score')).toContainText('63');
  await expect(dialog.getByRole('link', { name: 'Apollo 11 — NASA' }).first()).toBeVisible();
  expect(stats.freshCalls).toBe(0);
  await noOverflow(page);
});

test('known content scores stay visible while factual risk remains unresolved', async ({ page }, info) => {
  await mockAPI(page, { unverified: true });
  await page.goto('/');
  await expect(page.getByText('2 of 2 posts reviewed')).toBeVisible();
  const meter = page.getByTestId('harm-meter').first();
  await expect(meter).toContainText('Content only');
  await expect(meter).toContainText('0/100');
  await expect(meter).toHaveAttribute('aria-label', /factual risk unresolved/);
  await meter.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Factual risk unresolved' })).toBeVisible();
  await expect(dialog.locator('.detail-score')).toContainText('0');
  await expect(dialog.getByText('CONTENT HARM', {exact: true})).toBeVisible();
  await dialog.getByText('Score calculation', {exact: true}).click();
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
  await expect(page.getByRole('heading', {name: 'Preparing scored posts'})).toBeVisible();
  await expect(page.getByTestId('post-card')).toHaveCount(0);
  await expect(page.getByText('2 of 2 posts reviewed')).toBeVisible();
  expect(stats.batchCalls).toBe(1);
  expect(stats.reviews).toHaveLength(2);
});

test('scheduled recovery is visible and completes without clicking retry', async ({ page }) => {
  const stats = await mockAPI(page, {retrying: true, delay: 2000});
  await page.goto('/');
  await expect(page.getByRole('heading', {name: 'Preparing scored posts'})).toBeVisible();
  await expect(page.getByTestId('post-card')).toHaveCount(0);
  await expect(page.getByText('2 of 2 posts reviewed')).toBeVisible();
  await expect(page.getByTestId('post-card')).toHaveCount(2);
  expect(stats.batchCalls).toBe(1);
  await noOverflow(page);
});

test('retrying a missing review uses the batch cache guard rather than source refresh', async ({ page }) => {
  const options = {failReviews: true};
  const stats = await mockAPI(page, options);
  await page.addInitScript(post => localStorage.setItem('truth-reader-bookmarks', JSON.stringify({[post.id]: post})), posts[0]);
  await page.goto('/#saved');
  await expect(page.getByText('Check unavailable', {exact: true})).toHaveCount(1);
  await page.getByTestId('harm-meter').first().click();
  options.failReviews = false;
  await page.getByRole('button', {name: 'Retry review', exact: true}).click();
  await expect(page.getByRole('dialog').getByText('The record and its sources', {exact: true})).toBeVisible();
  expect(stats.batchCalls).toBe(2);
  expect(stats.freshCalls).toBe(0);
});

test('feed, pagination, search and saved posts', async ({ page }, info) => {
  const stats = await mockAPI(page);
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto('/');
  await expect(page.getByTestId('post-card')).toHaveCount(2);
  await expect(page.getByText('2 of 2 posts reviewed')).toBeVisible();
  await page.screenshot({ path: info.outputPath('feed.png'), fullPage: true });
  await noOverflow(page);
  await page.getByRole('button', {name: 'Reviewed', exact: true}).click();
  await page.getByRole('button', { name: 'Load more posts' }).click();
  await expect(page.getByTestId('post-card')).toHaveCount(3);
  await page.getByRole('textbox', { name: 'Search loaded posts' }).fill('inspiring');
  await expect(page.getByTestId('post-card')).toHaveCount(1);
  await page.getByRole('button', { name: 'Bookmark post', exact: true }).click();
  await page.getByRole('button', { name: 'Bookmarks', exact: true }).filter({ visible: true }).click();
  await expect(page.getByRole('heading', { name: 'Bookmarks', exact: true })).toBeVisible();
  await expect(page.getByTestId('post-card')).toHaveCount(1);
  await page.reload();
  await page.getByRole('button', { name: /Bookmarks/ }).filter({ visible: true }).first().click();
  await expect(page.getByTestId('post-card')).toHaveCount(1);
  expect(stats.maxActive).toBeLessThanOrEqual(2);
  expect(errors).toEqual([]);
});

test('all hundred comments get a queued review and details work', async ({ page }, info) => {
  const stats = await mockAPI(page);
  await page.goto('/');
  await expect(page.getByText('2 of 2 posts reviewed')).toBeVisible();
  const post = page.getByTestId('post-card').first();
  await post.getByRole('button', { name: 'Show first 100 comments' }).click();
  await expect(page.getByTestId('comment')).toHaveCount(10);
  await expect(page.getByText('100 of 100 reviews complete')).toBeVisible();
  expect(stats.reviews.filter(t => t.includes('Comment '))).toHaveLength(100);
  expect(new Set(stats.reviews).size).toBe(stats.reviews.length);
  expect(stats.maxActive).toBe(2);
  const meter = page.getByTestId('comment').first().getByTestId('harm-meter');
  if (info.project.name === 'mobile') await meter.tap(); else await meter.click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.getByRole('dialog').getByText('An expression of personal opinion, not a claim of fact.')).toBeVisible();
  await noOverflow(page);
  await page.screenshot({ path: info.outputPath('comment-review.png') });
  await page.getByRole('button', { name: 'Close review' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', { name: 'Show 20 more comments' }).click();
  await expect(page.getByTestId('comment')).toHaveCount(30);
  await page.getByRole('button', { name: 'Collapse comments' }).click();
  await post.getByRole('button', { name: 'Show first 100 comments' }).click();
  expect(stats.commentCalls).toBe(1);
  expect(stats.reviews).toHaveLength(102);
  expect(stats.batchCalls).toBe(2);
  expect(stats.pollCalls).toBeGreaterThan(0);
});

test('cached assessment appears while a different review is still pending', async ({ page }) => {
  const stats = await mockAPI(page, {savedFirstOnly: true, delay: 3000});
  await page.goto('/');
  await expect(page.getByText('1 of 2 posts reviewed')).toBeVisible();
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
  await expect(page.getByText('2 of 2 posts reviewed')).toBeVisible();
  const meter = page.getByTestId('post-card').first().getByTestId('harm-meter');
  if (info.project.name === 'desktop') {
    await meter.hover(); await expect(page.getByRole('tooltip')).toBeVisible();
    await page.screenshot({ path: info.outputPath('hover.png') });
  }
  await meter.focus(); await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('link', { name: 'Apollo 11 — NASA' }).first()).toHaveAttribute('href', 'https://www.nasa.gov/mission/apollo-11/');
  await expect(dialog.getByText(/Checked Nov/)).toBeVisible();
  for (let i = 0; i < 8; i++) { await page.keyboard.press('Tab'); expect(await page.evaluate(() => !!document.activeElement?.closest('dialog'))).toBeTruthy(); }
  await page.screenshot({ path: info.outputPath('sources.png') });
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0); await expect(meter).toBeFocused();
  await noOverflow(page);
});

test('partial comments and review failures stay explicit', async ({ page }) => {
  await mockAPI(page, { partial: true, failReviews: true });
  await page.addInitScript(saved => localStorage.setItem('truth-reader-bookmarks', JSON.stringify(Object.fromEntries(saved.map(post => [post.id, post])))), posts.slice(0, 2));
  await page.goto('/#saved');
  await expect(page.getByText('Check unavailable').first()).toBeVisible();
  const textPost = page.locator(`#post-${posts[0].id}`);
  await expect(textPost.getByTestId('harm-meter')).toContainText('Content only');
  await textPost.getByTestId('harm-meter').click();
  await expect(page.getByRole('dialog').getByText('This score covers content only because the fact check is unavailable.')).toBeVisible();
  await expect(page.getByRole('dialog').getByTestId('harm-breakdown')).toHaveCount(0);
  await page.getByRole('button', { name: 'Close review' }).click();
  await textPost.getByRole('button', { name: 'Show first 100 comments' }).click();
  await expect(page.getByText(/Only part of this thread is available/)).toBeVisible();
  const imagePost = page.locator(`#post-${posts[1].id}`);
  await expect(imagePost.getByText('Score unavailable')).toBeVisible();
  await imagePost.getByTestId('harm-meter').click();
  await expect(page.getByRole('dialog').getByText('Fact check unavailable')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Retry review' })).toBeEnabled();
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
  await expect(page.getByText('2 of 2 posts reviewed')).toBeVisible();
  await page.getByTestId('harm-meter').first().click();
  options.failReviews = true;
  await page.getByRole('button', { name: 'Recheck sources' }).click();
  await expect(page.getByText('The source recheck failed, so the saved review and its original check date are shown.')).toBeVisible();
  await expect(page.getByRole('dialog').getByRole('link', { name: 'Apollo 11 — NASA' }).first()).toBeVisible();
  await expect(page.getByRole('dialog').locator('.score-formula')).toHaveAttribute('aria-label', 'Content 12, plus factuality 30, plus authority 21, equals combined harm 63');
  await expect(page.getByRole('dialog').locator('.detail-score')).toContainText('63');
});

test('factuality changes post, image and comment meters with a cited breakdown', async ({ page }, info) => {
  await mockAPI(page, { verdict: 'disputed' });
  await page.goto('/');
  await expect(page.getByText('2 of 2 posts reviewed')).toBeVisible();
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
  await expect(page.getByText('100 of 100 reviews complete')).toBeVisible();
  await expect(page.getByTestId('comment').first().getByTestId('harm-meter')).toHaveAttribute('aria-label', /Combined harm, Moderate harm, 42 out of 100/);
});

test('refresh updates the total and evidence together', async ({ page }) => {
  const options: { verdict: 'disputed' | 'mixed' } = { verdict: 'disputed' };
  await mockAPI(page, options);
  await page.goto('/');
  await expect(page.getByText('2 of 2 posts reviewed')).toBeVisible();
  await page.getByTestId('harm-meter').first().click();
  options.verdict = 'mixed';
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
  await expect(page.getByText('2 of 2 posts reviewed')).toBeVisible();
  options.delay = 2500;
  await page.getByRole('button', { name: 'Show first 100 comments' }).first().click();
  await expect(page.getByText('Comments with identified harm will appear as their reviews finish.')).toBeVisible();
  await expect(page.getByTestId('comment')).toHaveCount(0);
  await expect(page.getByTestId('comment')).toHaveCount(2);
});

test('routine, benign, uncertain and failed comments are excluded with honest counts', async ({ page }, info) => {
  const stats = await mockAPI(page, { mixedComments: true });
  await page.goto('/');
  await expect(page.getByText('2 of 2 posts reviewed')).toBeVisible();
  await page.getByRole('button', { name: 'Show first 100 comments' }).first().click();
  await expect(page.getByText('3 of 4 reviews complete')).toBeVisible();
  await expect(page.getByText('6 retrieved · 2 routine replies skipped · 2 without identified harm')).toBeVisible();
  await expect(page.getByTestId('comment')).toHaveCount(1);
  await expect(page.getByTestId('comment')).toContainText('Harmful targeted campaign');
  expect(stats.reviews).not.toContain('Thank you, sir!');
  expect(stats.reviews).not.toContain('#MAGA 🇺🇸');
  await expect(page.getByRole('button', { name: 'Retry unavailable reviews' })).toBeVisible();
  await page.screenshot({ path: info.outputPath('filtered-comments.png'), fullPage: true });
  await page.getByTestId('comment').getByTestId('harm-meter').click();
  const findings = page.getByRole('region', { name: 'Contextual harm findings' });
  await expect(findings.locator('.finding-card').first()).not.toBeVisible();
  await findings.getByText('Harm findings', {exact: false}).click();
  await expect(findings.getByText('harassment campaign', { exact: true })).toBeVisible();
  await expect(findings.getByText('A call to mobilize harassment; participation is not established.')).toBeVisible();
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
    target: 'Black women', excerpt: 'The caricature and embedded stereotype.',
  };
  const stats = await mockAPI(page, {imageReply: true, savedReads: true, savedReviews: {'801': imageReview}});
  await page.goto('/');
  await page.getByRole('button', {name: 'Show first 100 comments'}).first().click();
  await expect(page.getByText('From the first 100 · Highest harm first')).toBeVisible();
  const comments = page.getByTestId('comment');
  await expect(comments).toHaveCount(2);
  await expect(comments.first()).toContainText('@reader2');
  await expect(comments.first().getByRole('link', {name: 'Open full-size image'})).toBeVisible();
  await expect(comments.first()).toContainText('target Black women');
  await expect(comments.nth(1)).toContainText('@reader1');
  expect(stats.reviews).toHaveLength(0);
});
