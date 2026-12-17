import { test, expect } from '@playwright/test';
import { expectCardJudgement } from './cardAssertions';
import { mockAPI, posts, review, selectFeedFilter } from './fixtures';
import { claimExplanation, factVerdict, publicExplanation, researchedVerdict } from '../src/claimResearch';
import { harmLevelForScore, severityLabel } from '../src/severity';

test('claim labels distinguish opinion, open verification and completed public research', () => {
  const fact = review(posts[0].content_text, 0, 'unverifiable').fact_check!;
  const claim = fact.claims[0];
  const check = fact.claim_research![0];
  claim.claim = 'I think the city spent $8 million on the bridge.';
  const limit = 'The published ledger covers construction but excludes land purchases.';
  for (const prefix of ['Search query', 'Query A', 'Query B', 'baseline_query', 'counter_query']) {
    expect(publicExplanation(`${prefix}: lookup terms\n${limit}`)).toBe(limit);
  }
  claim.explanation = 'The available evidence does not establish this assertion. ' + limit + ' ' + limit + '\nSearch: Verify the contract';
  fact.verdict = 'opinion';
  expect(factVerdict(fact)).toBe('Insufficient public data');
  expect(claimExplanation(claim, check)).toBe(limit);
  check.status = 'incomplete';
  expect(factVerdict(fact)).toBe('Unresolved');
  expect(claimExplanation(claim, check)).toBe('Awaiting source verification. ' + limit);
  expect(claimExplanation(claim)).toBe('Awaiting source verification. ' + limit);
  expect(researchedVerdict('opinion')).toBe('Unverifiable opinion');
  fact.claims = [];
  fact.verdict = 'opinion';
  fact.fact_check_status = 'no_verifiable_claim';
  fact.explanation = 'This statement expresses a personal preference.';
  expect(factVerdict(fact)).toBe('Unverifiable opinion');
  fact.verdict = 'no_verifiable_claim';
  expect(factVerdict(fact)).toBe('No checkable claim identified');
});

test('numerical harm bands use the same plain-language tiers at every boundary', () => {
  expect([0, 9, 10, 24, 25, 44, 45, 69, 70, 100].map(score => severityLabel[harmLevelForScore(score)]))
    .toEqual(['Minimal', 'Minimal', 'Low', 'Low', 'Moderate', 'Moderate', 'High', 'High', 'Critical', 'Critical']);
});

test('saved item lookup skips new reviews and shows matched evidence passages', async ({ page }, info) => {
  const stats = await mockAPI(page, {savedReads: true});
  await page.goto('/');
  await expect(page.getByText('2 reviewed posts')).toBeVisible();
  expect(stats.savedReads).toBe(2);
  expect(stats.reviews).toHaveLength(0);
  const meter = page.getByTestId('harm-meter').first();
  if (info.project.name === 'mobile') await meter.tap(); else await meter.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('.article-verdict')).toHaveText('Supported');
  await expect(dialog.locator('.article-verdict')).toBeVisible();
  const document = dialog.getByRole('region', {name: 'Sources'}).getByRole('listitem').filter({has: page.getByRole('link', {name: 'Apollo 11 — NASA'})});
  await dialog.getByRole('region', {name: 'Sources'}).getByRole('button', {name: /excerpt/i}).click();
  await expect(document.locator('blockquote')).toHaveText('The lunar landing took place on July 20, 1969.');
  await expect(document.locator('blockquote')).toBeVisible();
  await dialog.getByText('Review details', {exact: true}).click();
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
  await expectCardJudgement(first, 'MIXED');
  await expect(teaching.locator('q')).toHaveText('love your enemies, do good to those who hate you');
  await expect(teaching.locator('[lang="la"]')).toHaveCount(0);
  await expect(teaching).not.toContainText('Seek accountability while refusing retaliation.');
  const noComparison = page.getByTestId('post-card').nth(1);
  await expect(noComparison.getByTestId('ranked-teaching')).toHaveCount(0);
  await expect(noComparison.locator('.bible-judgement')).toHaveCount(0);
  await first.getByTestId('harm-meter').click();
  await page.getByRole('dialog').getByText('Review details', {exact: true}).click();
  const comparison = page.getByRole('dialog').getByTestId('christian-alignment');
  const sources = page.getByRole('dialog').getByRole('region', {name: 'Sources'});
  await expect(comparison.locator('summary')).toContainText('The Bible says...');
  await expect(comparison.locator('summary .bible-judgement')).toHaveText('MIXED', {useInnerText: true});
  await expect(comparison.locator('summary [lang="la"]')).toHaveText('Mixtum');
  await expect(comparison.locator('summary q')).toHaveText('love your enemies, do good to those who hate you');
  await expect(comparison.locator('summary')).not.toContainText('/100');
  const scripture = comparison.locator('.christian-scripture').getByText('Luke 6:27–28', {exact: true});
  await expect(scripture).not.toBeVisible();
  await comparison.locator('summary').focus();
  await page.keyboard.press('Enter');
  await expect(scripture).toBeVisible();
  await expect(sources.getByRole('link', {name: 'Luke 6:27–28'})).toHaveAttribute('href', 'https://ebible.org/eng-web/LUK06.htm#V27');
  await expect(comparison.locator('.christian-verse-text').first().locator('p')).toHaveCount(2);
  await expect(comparison.locator('.christian-verse-text').first()).toContainText('pray for those who mistreat you.');
  await expect(comparison.getByText('We should take revenge.', {exact: true})).toBeVisible();
  await expect(comparison.getByText('Seek accountability while refusing retaliation.', {exact: true})).toBeVisible();
  await expect(sources.getByRole('link', {name: '1 Thessalonians 5:18'})).toBeVisible();
  await expect(sources.getByRole('link', {name: 'Ephesians 4:25'})).toHaveCount(1);
  const shared = comparison.locator('.christian-evidence').filter({hasText: 'The county held the election as scheduled.'});
  await expect(shared.getByText('The benchmark fell 10.9% in the stated period.')).toBeVisible();
  await expect(shared.getByRole('list', {name: 'Reviewed assertions'}).getByRole('listitem')).toHaveCount(2);
  await expect(sources.locator('a[href="https://example.com/evidence"]')).toHaveCount(1);
  const mission = comparison.locator('.christian-evidence').filter({hasText: 'NASA records the lunar landing in 1969.'});
  await expect(mission.getByText('Apollo 11 landed in 1970.')).toBeVisible();
  await expect(sources.getByRole('link', {name: 'Apollo 11 — NASA'})).toHaveAttribute('href', 'https://www.nasa.gov/mission/apollo-11/');
  await noOverflow(page);
});

test('a partial grade explains its scope on request and attributes the baseline in the review', async ({page}, info) => {
  const result = review(posts[0].content_text, 0, 'disputed');
  const fact = result.fact_check!;
  const url = 'https://sources.example/mission-budget';
  fact.sources.push({url, title: 'Fixture mission budget'});
  fact.claims.push({claim: 'This was the most expensive mission ever.', verdict: 'unverifiable',
    explanation: 'Search: internal budget query', source_urls: [url]});
  fact.claim_research = [{claim_index: 1, query: 'internal budget query', status: 'inconclusive', sources_reviewed: 2,
    rebuttal: {status: 'baseline_documented', framing: 'The passage ranks costs without defining the missions being compared.',
      baseline: {publisher: 'Fixture Audit Office', verb: 'reported', fact: 'the cost of one mission.',
        topic: '', source_url: url, title: 'Fixture mission budget'}, counter_context: []}}];
  await mockAPI(page, {savedReads: true, savedReviews: {'501': result}});
  await page.goto('/');
  const card = page.locator('#post-501');
  await expect(card.getByTestId('actual-truth')).toHaveCount(0);
  await expect(card.getByRole('link', {name: 'Fixture mission budget'})).toHaveCount(0);
  await expect(card).not.toContainText('The passage ranks costs without defining the missions being compared.', {useInnerText: true});
  const byline = card.getByRole('heading', {name: posts[0].account.display_name, exact: true});
  if (info.project.name === 'mobile') {
    expect(await byline.evaluate(el => el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight))).toBeLessThanOrEqual(2);
  }
  const help = card.getByRole('button', {name: 'Explain partial review'});
  if (info.project.name === 'mobile') await help.tap(); else await help.hover();
  const tooltip = page.getByRole('tooltip');
  await expect(tooltip).toContainText('42/100 · Moderate');
  await expect(tooltip).toContainText('Factuality: Disputed');
  await expect(tooltip).toContainText('This score covers only harm the review could document.');
  await expect(tooltip).toContainText('The passage ranks costs without defining the missions being compared.');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  if (info.project.name === 'mobile') await byline.tap();
  else await page.keyboard.press('Escape');
  await expect(tooltip).toHaveCount(0);
  await card.getByTestId('harm-meter').click();
  const detail = page.getByRole('dialog');
  const summary = detail.getByTestId('actual-truth');
  await expect(summary.locator('.claim').first()).toContainText('Disputed', {useInnerText: true});
  await expect(summary.getByText('Baseline documented', {exact:true})).toBeVisible();
  await expect(detail.getByRole('region', {name: 'Sources', exact: true}).getByRole('link', {name: 'Fixture mission budget'})).toHaveAttribute('href', url);
  const claim = detail.locator('.claim').nth(1);
  await expect(claim.getByText('Baseline documented', {exact:true})).toBeVisible();
  await expect(claim.locator('.contextual-rebuttal')).toContainText('Fixture Audit Office reported the cost of one mission.');
  await expect(claim.getByRole('button', {name: /Source \d+:/})).toHaveCount(0);
  await expect(claim.getByText('Disputed · Context missing', {exact: true})).toHaveCount(0);
  await expect(detail.getByText('internal budget query', {exact: true})).toBeHidden();
  await detail.getByText('Review details', {exact: true}).click();
  const research = detail.locator('.review-appendix .article-claim-notes').filter({has: page.getByRole('heading', {name: 'Claim 2', exact: true})});
  await research.getByText('Search details', {exact: true}).click();
  await expect(research.locator('.passage-search-details dd')).toHaveText(['internal budget query', '2']);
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
  await expect(dialog.getByText('Insufficient public data', {exact: true})).toBeVisible();
  const claim = dialog.locator('.claim').nth(1);
  await expect(claim.getByText('The public records reviewed do not settle this claim.')).toBeVisible();
  await expect(claim.getByText('Follow-up public records', {exact: true})).toBeHidden();
  await expect(claim.getByText(/Search:/)).toHaveCount(0);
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
  await expect(page.getByRole('button', {name: 'Regrade saved scores', exact: true})).toHaveCount(0);
  await page.getByRole('dialog').getByText('Christian teaching', {exact: true}).click();
  await expect(page.getByRole('dialog').getByText(/Hebrew Bible or the New Testament/)).toBeVisible();
  await page.getByRole('button', {name: 'Close about'}).click();
  expect(stats.regradeCalls).toBe(0);
  await expect(page.getByText('2 reviewed posts')).toBeVisible();
  await page.getByTestId('harm-meter').first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByText('Review details', {exact: true}).click();
  await dialog.getByText('Score calculation', {exact: true}).click();
  await dialog.getByText('Review tools', {exact: true}).click();
  await dialog.getByRole('button', {name: 'Regrade saved score', exact: true}).click();
  await expect.poll(() => stats.regradeCalls).toBe(1);
  await expect(dialog.locator('.speaker-context')).toContainText('Fixture author/date attribution.', {useInnerText: true});
  await expect(dialog.getByRole('region', {name: 'Sources'}).getByRole('link', {name: 'Presidential role'})).toHaveAttribute('href', 'https://www.whitehouse.gov/administration/donald-j-trump/');
  await expect(dialog.locator('.checked-date time')).toHaveAttribute('datetime', '2026-11-26T07:00:00Z');
  await expect(dialog.locator('.regraded-date')).toContainText('impact-v4');
  options.failRegrade = true;
  await page.getByRole('button', { name: 'Regrade saved score', exact: true }).click();
  await expect(dialog.getByRole('button', {name: 'Regrade saved score'})).toBeEnabled();
  await expect(dialog.locator('.detail-score')).toContainText('63');
  await expect(dialog.getByRole('link', { name: 'Apollo 11 — NASA' }).first()).toBeVisible();
  expect(stats.freshCalls).toBe(0);
  await noOverflow(page);
});

test('unresolved factual risk shows the reading and keeps the zero out of the headline', async ({ page }, info) => {
  await mockAPI(page, { unverified: true });
  await page.goto('/#home?filter=reviewed');
  await expect(page.getByText('2 reviewed posts')).toBeVisible();
  const meter = page.getByTestId('harm-meter').first();
  await expect(page.getByTestId('post-card').first().locator('.fact-badge')).toHaveText('Insufficient public data');
  await expect(meter).toHaveText('Assessment limits');
  await expect(meter).not.toContainText('0/100');
  const help = page.getByRole('button', {name: 'Explain assessment limits'}).first();
  await expect(help).toHaveAccessibleDescription(/too little evidence to give this item a harm score/);
  if (info.project.name === 'mobile') await help.tap(); else await help.focus();
  const tooltip = page.getByRole('tooltip');
  await expect(tooltip).toContainText('There is too little evidence to give this item a harm score.');
  await expect(tooltip).toContainText('The public records reviewed do not settle this claim.');
  await expect(tooltip).not.toContainText('/100');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(help).toHaveAttribute('aria-describedby', await tooltip.getAttribute('id') as string);
  if (info.project.name === 'mobile') await help.tap(); else await page.keyboard.press('Escape');
  await expect(tooltip).toHaveCount(0);
  await meter.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('.article-harm')).toHaveText('Assessment limits');
  await dialog.getByText('Review details', {exact: true}).click();
  await dialog.getByText('What was assessed', {exact: true}).click();
  await expect(dialog.getByRole('heading', { name: 'Assessment limits' })).toBeVisible();
  await expect(dialog.locator('.detail-score')).toHaveCount(0);
  await expect(dialog.locator('.score-details')).toHaveAttribute('open', '');
  await expect(dialog.locator('.score-formula')).toHaveCount(0);
  await expect(dialog.getByText('Evidence gap · Risk unresolved.', {exact: true})).toBeVisible();
  await dialog.locator('.evidence-gap').scrollIntoViewIfNeeded();
  await page.screenshot({path: info.outputPath('unresolved-risk.png')});
  await noOverflow(page);
});

test('unassessed media and a documented claim with an unscored harm review have independent factuality labels', async ({page}) => {
  const missing = {...posts[1], content_text: '', media_attachments: [{type: 'video', url: 'https://fixtures.invalid/clip.mp4'}]};
  const absent = review('', 0, 'opinion');
  Object.assign(absent.fact_check!, {verdict: 'no_verifiable_claim', fact_check_status: 'no_verifiable_claim'});
  Object.assign(absent.harm!, {level: 'none', score: 0});
  absent.fact_check!.content_harm.findings = [];

  const assessed = review(posts[0].content_text);
  assessed.has_scored_evidence = false;
  assessed.christlike = {verdict: 'aligns', rubric_version: 'fixture', signals: [{
    trait: 'truthful_speech', direction: 'supports', behavior: 'Checking the historical record', source: 'text',
    excerpt: assessed.fact_check!.claims[0].claim, application: 'The statement agrees with the cited record.',
    scripture: {reference: '1 Thessalonians 5:21', teaching: 'Test what you hear.', url: 'https://ebible.org/eng-web/1TH05.htm#V21'},
  }]};
  await mockAPI(page, {savedReads: true, savedReviews: {'500': absent, '501': assessed}});
  await page.route('**/api/feed?limit=10', route => route.fulfill({json: {posts: [posts[0], missing], next_cursor: null}}));
  await page.goto('/');
  await selectFeedFilter(page, 'All reviewed');
  const media = page.locator('#post-500');
  await expect(media.getByTestId('harm-meter')).toHaveText('Assessment limits');
  await expect(media.locator('.fact-badge')).toHaveText('Unassessed');
  await expect(media.getByRole('button', {name: 'Factuality: Unassessed. View fact check and sources'})).toHaveText('Unassessed');
  await expect(media).not.toContainText(/0\/100|No checkable claim identified|Judgement:/);
  await expect(media.locator('.bible-judgement')).toHaveCount(0);
  await media.getByRole('button', {name: 'Review & sources'}).click();
  const detail = page.getByRole('dialog');
  await expect(detail.getByTestId('actual-truth')).toContainText('The attachment was unavailable to the reviewer.');
  await expect(detail.getByTestId('actual-truth')).not.toContainText('The saved review identified no checkable factual claim.');
  await detail.getByRole('button', {name: 'Close review'}).click();

  const post = page.locator('#post-501');
  await expect(post.getByTestId('harm-meter')).toHaveText('Assessment limits');
  await expect(post.getByTestId('harm-meter')).toHaveAccessibleName(/Factuality: Supported/);
  await expect(post.getByText('Supported', {exact: true})).toHaveCount(0);
  await expectCardJudgement(post, 'AMEN');
  await expect(post.getByTestId('ranked-teaching').locator('q')).toHaveText('Test all things, and hold firmly that which is good.');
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

test('a legacy bookmark keeps its original and can recover a missing review', async ({page}) => {
  const stats = await mockAPI(page);
  let ready = false;
  await page.route('**/api/editorial/posts/501', route => ready ?
    route.fulfill({json: {item: posts[0], review: review(posts[0].content_text)}}) : route.fulfill({status: 404, json: {}}));
  await page.addInitScript(post => localStorage.setItem('truth-reader-bookmarks', JSON.stringify({[post.id]: post})), posts[0]);
  await page.goto('/#saved');
  const card = page.getByTestId('post-card');
  await expect(card.getByText('No completed review available.')).toBeVisible();
  await expect(card.getByTestId('card-original')).toContainText(posts[0].content_text);
  await expect(card.getByTestId('harm-meter')).toHaveCount(0);
  ready = true;
  await card.getByRole('button', {name: 'Retry'}).click();
  await expect(card.getByTestId('harm-meter')).toBeVisible();
  expect(stats.reviews).toHaveLength(0);
});

test('feed, pagination, search and saved posts', async ({ page }, info) => {
  const stats = await mockAPI(page);
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto('/');
  await expect(page.getByTestId('post-card')).toHaveCount(2);
  await expect(page.getByText('2 reviewed posts')).toBeVisible();
  await page.screenshot({ path: info.outputPath('feed.png'), fullPage: true });
  await noOverflow(page);
  await selectFeedFilter(page, 'All reviewed');
  await page.getByRole('button', { name: 'Load more posts' }).click();
  await expect(page.getByTestId('post-card')).toHaveCount(3);
  await page.getByRole('searchbox', { name: 'Search reviewed archive' }).fill('inspiring');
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
  const search = page.getByRole('searchbox', { name: 'Search reviewed archive' });
  await expect(search).toBeFocused();
  await search.fill('Apollo');
  await page.getByRole('button', { name: 'Clear search' }).press('Enter');
  await expect(search).toBeFocused();
  await expect(search).toHaveValue('');

  await mediaTab.press('Enter');
  await mediaTab.press('ArrowDown');
  const menu = page.getByRole('menu', {name: 'Feed filters'});
  await expect(menu.getByRole('menuitemradio', {name: 'With claims', checked: true})).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(menu.getByRole('menuitemradio', {name: 'High harm'})).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(menu).toBeHidden();
  await expect(mediaTab).toBeFocused();
  await expect(mediaTab).toHaveAccessibleDescription('Filter: High harm');
  await search.fill('unmatched phrase');
  await page.getByRole('button', { name: 'Show all reviewed posts' }).press('Enter');
  await expect(postsTab).toBeFocused();
  await expect(page).toHaveURL(/#home\?filter=reviewed$/);
  await expect(postsTab).toHaveAccessibleDescription('Filter: All reviewed');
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
  const lead = page.getByRole('dialog').getByTestId('actual-truth');
  await expect(lead).toContainText('This fixture represents targeted abusive language.');
  await expect(lead.locator('q')).toContainText('Comment ');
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
  await expect(first.getByTestId('harm-meter')).toHaveAccessibleName(/Factuality: Supported/);
  await expect(first.getByText('Supported', {exact: true})).toHaveCount(0);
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
    await expect(tooltip.getByText('Supported', {exact: true})).toBeVisible();
    await expect(meter).toHaveAttribute('aria-describedby', await tooltip.getAttribute('id') as string);
    await tooltip.hover();
    await page.screenshot({ path: info.outputPath('hover.png') });
    await page.keyboard.press('Escape');
    await expect(tooltip).toHaveCount(0);
  }
  await meter.focus(); await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog');
  await expect(dialog).toHaveAccessibleName('Review & sources');
  const close = dialog.getByRole('button', { name: 'Close review' });
  await expect(close).toBeFocused();
  await expect(dialog.locator('.review-appendix')).not.toHaveAttribute('open');
  await expect(dialog.locator('.score-details')).not.toHaveAttribute('open');
  await close.press('Shift+Tab');
  const share = dialog.getByRole('button', {name: /Copy review link|Share review/});
  await expect(share).toBeFocused();
  await share.press('Shift+Tab');
  const bibliography = dialog.getByRole('region', {name: 'Sources'});
  await expect(bibliography.locator('a:visible, summary:visible').last()).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(share).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(close).toBeFocused();
  await expect(dialog.getByRole('link', { name: 'Apollo 11 — NASA' }).first()).toHaveAttribute('href', 'https://www.nasa.gov/mission/apollo-11/');
  await page.keyboard.press('Tab');
  await expect(dialog.locator('.review-appendix > summary')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(dialog.getByText(/Checked Nov/)).toBeVisible();
  for (let i = 0; i < 8; i++) { await page.keyboard.press('Tab'); expect(await page.evaluate(() => !!document.activeElement?.closest('dialog'))).toBeTruthy(); }
  await page.screenshot({ path: info.outputPath('sources.png') });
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
  await expect(page.getByText('0 of 2 eligible replies reviewed · 2 unavailable')).toBeVisible();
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
  await page.getByRole('dialog').getByText('Review details', {exact: true}).click();
  await page.getByRole('dialog').getByText('Score calculation', {exact: true}).click();
  await page.getByText('Review tools', {exact: true}).click();
  await page.getByRole('button', { name: 'Recheck sources' }).click();
  await expect(page.getByRole('button', {name: 'Recheck sources'})).toBeEnabled();
  await expect(page.getByRole('dialog').getByRole('link', { name: 'Apollo 11 — NASA' }).first()).toBeVisible();
  await expect(page.getByRole('dialog').locator('.score-formula')).toHaveAttribute('aria-label', 'Content 12 (Low), plus factuality 30, plus authority 21, equals combined harm 63 (High)');
  await expect(page.getByRole('dialog').locator('.detail-score')).toContainText('63');
});

test('factuality changes post, image and comment meters with a cited breakdown', async ({ page }, info) => {
  await mockAPI(page, { verdict: 'disputed' });
  await page.goto('/');
  await expect(page.getByText('2 reviewed posts')).toBeVisible();
  const post = page.getByTestId('post-card').first();
  const meter = post.getByTestId('harm-meter');
  await expect(meter).toHaveAttribute('aria-label', /Combined harm, High harm, 63 out of 100/);
  await expect(meter).toHaveText('63/100 High harm');
  await expect(post.locator('.rank-factuality-risk')).toHaveText('30/60');
  await expect(page.getByTestId('post-card').nth(1).getByTestId('harm-meter')).toContainText('63');
  if (info.project.name === 'desktop') {
    await meter.hover();
    const tooltip = page.getByRole('tooltip');
    await expect(tooltip).toContainText('63/100 · High');
    await expect(tooltip.getByText('Disputed', {exact: true})).toBeVisible();
    await expect(tooltip.locator('.score-formula')).toHaveCount(0);
    const bounds = await tooltip.boundingBox();
    expect(bounds!.y).toBeGreaterThanOrEqual(0);
    expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(page.viewportSize()!.height);
    await page.screenshot({ path: info.outputPath('factuality-hover.png') });
  }
  if (info.project.name === 'mobile') await meter.tap(); else await meter.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('.article-harm')).toContainText('63/100');
  await expect(dialog.locator('.article-risk')).toHaveText('30/60 · Factuality risk');
  await expect(dialog.locator('.score-formula')).toBeHidden();
  await dialog.getByText('Review details', {exact: true}).click();
  await dialog.getByText('Score calculation', {exact: true}).click();
  await expect(dialog.locator('.score-formula')).toHaveAttribute('aria-label', 'Content 12 (Low), plus factuality 30, plus authority 21, equals combined harm 63 (High)');
  await expect(dialog.locator('.detail-score')).toHaveText('63 / 100 · High');
  await expect(dialog.locator('.harm-breakdown')).toContainText(/Claim 1\b/, {useInnerText: true});
  await expect(dialog.getByRole('link', { name: 'Apollo 11 — NASA' }).first()).toBeVisible();
  await expect(dialog.locator('.score-details')).toHaveAttribute('open', '');
  await expect(dialog.locator('.score-formula .formula-tier')).toHaveText(['· Low', '· High']);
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
  await page.getByRole('dialog').getByText('Review details', {exact: true}).click();
  await page.getByRole('dialog').getByText('Score calculation', {exact: true}).click();
  await page.getByText('Review tools', {exact: true}).click();
  await page.getByRole('button', { name: 'Recheck sources' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('.score-formula')).toHaveAttribute('aria-label', 'Content 12 (Low), plus factuality 20, plus authority 16, equals combined harm 48 (High)');
  await expect(dialog.locator('.detail-score')).toContainText('48');
  await expect(dialog.getByTestId('actual-truth').locator('.article-verdict')).toHaveText('Mixed evidence');
});

test('pending comments stay hidden until harm is identified', async ({ page }) => {
  const options = { delay: 10, partial: true };
  await mockAPI(page, options);
  await page.goto('/');
  await expect(page.getByText('2 reviewed posts')).toBeVisible();
  options.delay = 2500;
  await page.getByRole('button', { name: 'Show first 100 comments' }).first().click();
  await expect(page.getByText('0 of 2 eligible replies reviewed')).toBeVisible();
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
  await page.getByRole('dialog').getByText('Review details', {exact: true}).click();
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
  await expect(comments.first()).not.toContainText('Black women');
  await expect(comments.first()).not.toContainText('The caricature and embedded stereotype.');
  await expect(comments.nth(1)).toContainText('@reader1');
  await comments.first().getByRole('button', {name: 'Review & sources'}).click();
  const detail = page.getByRole('dialog');
  await detail.getByText('Review details', {exact: true}).click();
  await expect(detail.getByRole('heading', {name: 'Targets', exact: true})).toBeVisible();
  await expect(detail.getByTestId('actual-truth')).toContainText(imageReview.fact_check!.summary);
  const attachment = detail.getByRole('region', {name: 'Attachments', exact: true});
  await expect(attachment).toContainText('Image evidence · reviewer description');
  await expect(attachment).toContainText('The caricature and embedded stereotype.');
  expect(stats.reviews).toHaveLength(0);
});
