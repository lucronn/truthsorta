import { test, expect } from '@playwright/test';
import { mockAPI, posts, review } from './fixtures';
import type { ChristianObservation, RankingEntry, Rankings } from '../src/types';
import saved from './fixtures/saved-claim-passages.json' with { type: 'json' };

function fixture(): Rankings {
  const post = (index: number): RankingEntry => ({rank: index + 1, item: posts[index], parent: null, review: review(posts[index].content_text, 0, 'disputed'), factuality_points: 30,
    disputed_claims: 1, mixed_claims: 0, unverified_claims: 0, harmful_comments: 0, avatar_available: false});
  const comment = {...posts[0], id: '800', content_text: '[PREVIEW FIXTURE] You are a worthless fool and should be ashamed.', account: {id: '42', acct: 'fixture_reader', display_name: 'Fixture Reader', avatar: 'https://fixtures.invalid/avatar.svg'}, replies_count: 0};
  return {untruthful_posts: [post(0)], harmful_posts: [post(0), post(1)], commenters: [{...post(0), item: comment, parent: posts[0], review: review(comment.content_text, 0, 'opinion'), factuality_points: 0, disputed_claims: 0, harmful_comments: 4, avatar_available: true}],
    coverage: {posts_observed: 4, posts_reviewed: 3, comments_observed: 100, comments_reviewed: 80, excluded_reviews: 21, harmful_commenters: 1, oldest_post: posts[2].created_at, newest_post: posts[0].created_at},
    generated_at: '2026-11-26T12:00:00Z', scope: 'Saved reviews only; first 100 comments per opened thread. Not an all-time ranking.',
    methodology: {untruthful: 'Sourced disputed and mixed claims only. Unverified claims add no falsehood points.', harmful: 'Combined harm includes content, factuality and authority.', commenters: 'One entry per account, using the highest-harm saved comment. Not a character assessment.'}};
}

test('top20 is read only and supports categories, avatars and review details', async ({page}, info) => {
  const stats = await mockAPI(page);
  let reads = 0;
  await page.route('**/api/rankings', route => { reads++; return route.fulfill({json: fixture()}); });
  await page.goto('/#top20');
  await expect(page.getByRole('heading', {name: 'The receipts disagree'})).toBeVisible();
  await expect(page.getByTestId('ranked-card')).toHaveCount(1);
  await expect(page.getByText('Showing 1 of up to 20 posts', {exact: false})).toBeVisible();
  await expect(page.getByTestId('ranked-card')).toContainText('Doesn’t check out · 30/60');
  const reason = page.getByTestId('ranked-card').locator('.rank-reason');
  await expect(reason).not.toHaveAttribute('open');
  await expect(reason.locator('p')).not.toBeVisible();
  await reason.locator('summary').focus();
  await page.keyboard.press('Enter');
  await expect(reason.locator('p')).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(reason.locator('p')).not.toBeVisible();
  await page.getByRole('tab', {name: 'Harmful posts'}).click();
  await expect(page.getByTestId('ranked-card')).toHaveCount(2);
  await page.getByRole('tab', {name: 'Commenters', exact: true}).click();
  const card = page.getByTestId('ranked-card');
  await expect(card).toHaveCount(1);
  await expect(card.getByRole('link', {name: '@fixture_reader', exact: true})).toBeVisible();
  await expect(card.locator('.avatar img')).toHaveAttribute('src', 'https://fixtures.invalid/avatar.svg');
  await expect(card).toContainText('You are a worthless fool and should be ashamed.');
  await expect(card.getByText('4 harmful comments in the reviewed sample', {exact: false})).not.toBeVisible();
  await card.locator('.rank-reason summary').click();
  await expect(card.getByText('4 harmful comments in the reviewed sample', {exact: false})).toBeVisible();
  await card.locator('.rank-reason summary').click();
  await page.getByText('How the receipts were counted', {exact: true}).click();
  await expect(page.getByText('Not a character assessment.', {exact: false})).toBeVisible();
  await page.screenshot({path: info.outputPath('ranked-commenters.png'), fullPage: true});
  await card.getByRole('button', {name: 'Read the review & sources'}).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.getByRole('region', {name: 'Review at a glance'})).toBeVisible();
  const score = page.getByRole('dialog').locator('.score-details');
  await expect(score).not.toHaveAttribute('open');
  await expect(score.locator('.score-rationale')).not.toBeVisible();
  await page.getByRole('dialog').getByRole('button', {name: /Score breakdown/}).click();
  await expect(score).toHaveAttribute('open');
  await expect(score.locator('.score-rationale')).toBeVisible();
  await expect(score.locator('summary')).toBeFocused();
  await page.screenshot({path: info.outputPath('expanded-score-explanation.png')});
  await page.getByRole('button', {name: 'Close review'}).click();
  await card.getByTestId('harm-meter').click();
  await expect(page.getByRole('dialog').locator('.score-details')).not.toHaveAttribute('open');
  await page.getByRole('button', {name: 'Close review'}).click();
  await page.getByRole('button', {name: 'Refresh saved rankings'}).click();
  await expect.poll(() => reads).toBe(2);
  expect(stats.feedCalls).toBe(0); expect(stats.commentCalls).toBe(0); expect(stats.reviews).toHaveLength(0); expect(stats.batchCalls).toBe(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
  await page.getByRole('tab', {name: 'Commenters', exact: true}).focus();
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByRole('tab', {name: 'Harmful posts'})).toBeFocused();
  await expect(page.getByRole('tab', {name: 'Harmful posts'})).toHaveAttribute('aria-selected', 'true');
});

test('top20 navigation and empty/error states stay explicit', async ({page}) => {
  const stats = await mockAPI(page);
  let fail = true;
  await page.route('**/api/rankings', route => fail ? route.fulfill({status: 503, json: {detail: {code: 'cache_unavailable'}}}) : route.fulfill({json: {...fixture(), untruthful_posts: [], harmful_posts: [], commenters: []}}));
  await page.goto('/');
  await expect(page.getByText('2 of 2 posts reviewed')).toBeVisible();
  const before = stats.reviews.length;
  await page.getByRole('button', {name: 'Hall of Claims', exact: true}).filter({visible: true}).click();
  await expect(page.getByRole('alert')).toContainText('The Hall of Claims couldn’t be loaded.');
  fail = false;
  await page.getByRole('button', {name: 'Try again', exact: true}).click();
  await expect(page.getByText('No qualifying posts yet.')).toBeVisible();
  await expect(page.getByText('Missing evidence does not count as falsehood.', {exact: false})).toBeVisible();
  await page.getByRole('tab', {name: 'Commenters'}).click();
  await expect(page.getByText('No qualifying comments yet.')).toBeVisible();
  expect(stats.reviews.length).toBe(before);
  await page.reload();
  await expect(page.getByRole('heading', {name: 'Hall of Claims', exact: true})).toBeVisible();
  expect(stats.feedCalls).toBe(1);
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
  data.harmful_posts[1].item = {...data.harmful_posts[1].item, content_text: ''};
  await page.route('**/api/rankings', route => route.fulfill({json: data}));
  await page.goto('/#top20');
  await page.getByTestId('ranked-card').getByTestId('harm-meter').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('region', {name: 'Review at a glance'})).toBeVisible();
  await expect(dialog.locator('.original-item')).not.toHaveAttribute('open');
  await expect(dialog.locator('.score-details')).not.toHaveAttribute('open');
  await expect(dialog.locator('.score-rationale')).not.toBeVisible();
  await expect(dialog.locator('.findings-details')).not.toHaveAttribute('open');
  await expect(dialog.locator('.limitations-details')).not.toHaveAttribute('open');
  await expect(dialog.locator('.fact-explanation')).not.toHaveAttribute('open');
  await page.screenshot({path: info.outputPath('concise-review.png')});
  await dialog.getByRole('button', {name: /Claims and sources/}).click();
  const quotes = dialog.locator('.claim-quote');
  await expect(quotes.nth(0)).toHaveText('CLAIM: I did not say Apollo 11 landed in 1970.');
  await expect(quotes.nth(1)).toHaveText('CLAIM: NASA records a lunar landing in July 1969.');
  const explanation = dialog.locator('.claim-assessment').first();
  await expect(explanation.locator('p')).not.toBeVisible();
  if (info.project.name === 'mobile') await explanation.locator('summary').tap(); else await explanation.locator('summary').click();
  await expect(explanation.locator('p')).toBeVisible();
  await expect(dialog.locator('.claim').nth(1).getByRole('link', {name: 'Apollo 11 — NASA'})).toBeVisible();
  await expect(dialog.locator('.reviewed-assertion').first()).toContainText('Reviewed assertion: Apollo 11 landed in 1970.');
  await expect(dialog.getByText('1 not verified', {exact: true})).toHaveCount(1);
  expect(await quotes.nth(0).evaluate(el => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(14);
  await page.screenshot({path: info.outputPath('claim-clarity.png')});
  await page.getByRole('button', {name: 'Close review'}).click();
  await page.getByRole('tab', {name: 'Harmful posts'}).click();
  await page.getByTestId('ranked-card').nth(1).getByTestId('harm-meter').click();
  await expect(dialog.getByText('Image claim · reviewer interpretation')).toBeVisible();
  await expect(dialog.locator('.claim-quote')).toHaveCount(0);
  await expect(dialog.getByText('This saved interpretation is not a verified verbatim transcript of the image.')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
});

test('unmatched assertions open one shared original without invented quotation or new processing', async ({page}) => {
  const stats = await mockAPI(page);
  const data = fixture();
  const row = data.untruthful_posts[0];
  row.item = {...row.item, content_text: 'A public speech with context. '.repeat(90) + 'The final original sentence.'};
  row.review = review(row.item.content_text);
  row.review.fact_check!.claims[0].claim = 'A paraphrase with no matching passage.';
  await page.route('**/api/rankings', route => route.fulfill({json: data}));
  await page.goto('/#top20');
  await page.getByTestId('ranked-card').getByTestId('harm-meter').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('region', {name: 'Review at a glance'})).toBeVisible();
  await dialog.getByRole('button', {name: /Claims and sources/}).click();
  await expect(dialog.getByText('Reviewed assertion · paraphrase')).toBeVisible();
  await expect(dialog.locator('.unmatched-claim h4')).toHaveText('A paraphrase with no matching passage.');
  await expect(dialog.locator('.claim-quote')).toHaveCount(0);
  await expect(dialog.locator('.original-item')).not.toHaveAttribute('open');
  await dialog.getByRole('button', {name: 'Read original text', exact: true}).click();
  await expect(dialog.locator('.original-item')).toHaveAttribute('open');
  await expect(dialog.locator('.original-item summary')).toBeFocused();
  await expect(dialog.locator('.original-item blockquote')).toHaveText(row.item.content_text);
  await expect(dialog.getByText(row.item.content_text, {exact: true})).toHaveCount(1);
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
  await page.route('**/api/rankings', route => route.fulfill({json: data}));
  await page.goto('/#top20');
  await page.getByTestId('ranked-card').getByTestId('harm-meter').click();
  const dialog = page.getByRole('dialog');
  const sixth = dialog.locator('.claim').nth(5);
  const seventh = dialog.locator('.claim').nth(6);
  await expect(sixth.locator('.claim-quote')).toHaveText('CLAIM: ' + saved.expected_passages['6']);
  await expect(seventh.locator('.claim-quote')).toHaveText('CLAIM: ' + saved.expected_passages['7']);
  await expect(sixth.locator('.long-claim')).toHaveCount(0);
  await expect(seventh.locator('.long-claim')).toHaveCount(0);
  await expect(seventh.locator('.claim-assessment')).not.toHaveAttribute('open');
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


test('compact ranked node labels the targets and groups Scripture while keeping the record', async ({page}, info) => {
  const stats = await mockAPI(page);
  const data = fixture();
  const item = data.commenters[0];
  const original = 'The post links undocumented immigrants with several public benefits.';
  const closing = 'This final sentence is present only in the full comment.';
  item.item.content_text = 'Opening context. '.repeat(17) + original + ' ' + closing;
  const fact = item.review.fact_check!;
  item.review.harm!.score = 69;
  item.review.harm!.level = 'high';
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
  await page.route('**/api/rankings', route => route.fulfill({json: data}));
  await page.goto('/#hall-of-claims');
  await page.getByRole('tab', {name: 'Commenters', exact: true}).click();
  const card = page.locator('#ranked-item-800');
  await expect(card.locator('.rank-targets')).toContainText('undocumented immigrants · Muslims');
  await expect(card.locator('.rank-targets')).not.toContainText('Speculation only');
  await expect(card.locator('.rank-excerpt .original-text')).toHaveText(original);
  await expect(card.getByTestId('harm-meter')).toHaveText('69/100High harm');
  await expect(card).toContainText('5 disputed · 1 not verified');
  const teaching = card.getByTestId('ranked-teaching');
  await expect(teaching.getByRole('link', {name: 'Ephesians 4:25'})).toHaveCount(1);
  await expect(teaching).toContainText('5 disputed claims about undocumented immigrants.');
  await expect(teaching).toContainText('James rebukes cursing people who bear God’s likeness.');
  await expect(teaching.locator('.rank-application')).toHaveCount(3);
  await expect(card.getByText(closing, {exact: false})).not.toBeVisible();
  const compact = await card.boundingBox();
  expect(compact!.height / compact!.width).toBeLessThan(2);
  await card.screenshot({path: info.outputPath('compact-ranked-node.png')});
  await card.getByText('Full comment and ranking context', {exact: true}).click();
  await expect(card.locator('.rank-reason .original-text')).toHaveText(item.item.content_text);
  await card.getByRole('button', {name: 'Read the review & sources'}).click();
  const full = page.getByRole('dialog').getByTestId('christian-alignment');
  await full.locator('summary').click();
  await expect(full.getByRole('link', {name: 'Ephesians 4:25'})).toHaveCount(5);
  expect(stats.reviews).toHaveLength(0);
  expect(stats.batchCalls).toBe(0);
});

test('image-only ranked cards show reviewer evidence and disclose the original attachment', async ({page}) => {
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
  await expect(card).toContainText('Image evidence · reviewer description');
  await expect(card).toContainText(image.excerpt);
  await expect(card.locator('.rank-targets')).toContainText('Black women');
  await expect(card.getByRole('link', {name: 'Open full-size image'})).not.toBeVisible();
  await card.getByText('Full comment and ranking context', {exact: true}).click();
  await expect(card.getByRole('link', {name: 'Open full-size image'})).toBeVisible();
});

test('Fact-ish cards use Sorta true for mixed records and keep detailed verdict labels', async ({page}) => {
  await mockAPI(page);
  const data = fixture();
  const row = data.untruthful_posts[0];
  row.review = review(row.item.content_text, 0, 'mixed');
  row.review.fact_check!.claims[0].verdict = 'mixed';
  row.disputed_claims = 0;
  row.mixed_claims = 1;
  row.factuality_points = 14;
  data.harmful_posts = data.harmful_posts.map(entry => entry.item.id === row.item.id ? row : entry);
  await page.route('**/api/rankings', route => route.fulfill({json: data}));
  await page.goto('/#hall-of-claims');
  await expect(page.getByRole('tab', {name: 'Fact-ish'})).toHaveAttribute('aria-selected', 'true');
  const card = page.getByTestId('ranked-card');
  await expect(card).toContainText('Sorta true · 14/60 factuality risk');
  await card.getByRole('button', {name: 'Read the review & sources'}).click();
  await expect(page.getByRole('dialog').locator('.claim-verdict')).toHaveText('Mixed evidence');
});
