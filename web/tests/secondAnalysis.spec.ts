import { expect, test, type Page } from '@playwright/test';
import type { AnalysisEvidence, SecondAnalysisReport } from '../src/secondAnalysisApi';
import type { Post } from '../src/types';
import { fixtureComment, mockAPI, posts, review } from './fixtures';

const claim = 'The new library is fully funded.';
const passage = 'Construction funds require a separate appropriation.';
const source = 'https://records.example.org/meetings/library#appropriations';
const budget = 'https://budget.example.org/library/capital-plan';
const item: Post = {...posts[0], id: '410', account: {acct: 'library_reader'},
  content_text: claim + ' The vote on the plan was unanimous.',
  media_attachments: ['plan', 'plan', 'minutes'].map((name, i) =>
    ({id: String(i), type: 'image', url: 'https://fixtures.invalid/' + name + '.svg'}))};

function cite(origin: AnalysisEvidence['origin'], quote: string, details: Partial<AnalysisEvidence> = {}): AnalysisEvidence {
  return {origin, quote, speaker: null, image_index: null, claim_index: null, source_url: null, uncertain: false, ...details};
}

const emptyReport: SecondAnalysisReport = {policy: 'second-reading-v1', model: 'gpt-6.2-sol',
  checked_at: '2026-12-03T18:30:00Z', findings: [], limitations: [], lesson_ids: [], reviewer_checks: []};
const fullReport: SecondAnalysisReport = {...emptyReport, findings: [
  {section: 'review_gaps', topic: 'source_scope', status: 'supported', attribution: 'review', title: 'The review omitted the funding condition',
    explanation: 'The review treated the planning vote as approval of all construction spending.',
    alternative_reading: 'The author may have meant that the design work is funded.',
    evidence: [cite('reviewed_claim', claim, {claim_index: 0}), cite('source', passage, {claim_index: 0, source_url: source})],
    lesson_ids: ['source_scope']},
  {section: 'rhetoric_and_harm', topic: 'rhetorical_target', status: 'possible', attribution: 'unclear', title: 'Whose consensus did the headline describe?',
    explanation: 'The screenshot may describe support for a smaller planning committee.',
    alternative_reading: 'The unclear heading could also refer to the full board.',
    evidence: [cite('screenshot', 'The [unclear] agreed on the plan.', {image_index: 1, uncertain: true})], lesson_ids: []},
  {section: 'counterreadings', topic: 'counterevidence', status: 'supported', attribution: 'review', title: 'The vote concerned a plan',
    explanation: 'The words “on the plan” narrow the scope of the unanimous vote.',
    alternative_reading: 'The minutes leave open whether members had agreed on a construction budget earlier.',
    evidence: [cite('post', 'The vote on the plan was unanimous.', {speaker: '@library_reader'}),
      cite('source', 'Only design work is funded in the current year.', {claim_index: 0, source_url: budget})], lesson_ids: ['counterevidence']},
], limitations: ['The original review marked at least one screenshot transcript as uncertain.'],
  lesson_ids: ['source_scope', 'counterevidence'], reviewer_checks: [
    {id: 'source_scope', instruction: 'Compare the claim and its cited passage on the event, dates, population, measure, and strength of the conclusion.'},
    {id: 'counterevidence', instruction: "Compare the review's interpretation with the strongest competing reading supported by the item or its cited evidence."},
  ]};
const available = {status: 'available', report: null, applied_checks: []};
const processing = {status: 'processing', report: null, applied_checks: [], retry_after_seconds: 1};
const ready = (report: SecondAnalysisReport, applied_checks: string[] = []) => ({status: 'ready', report, applied_checks});

async function archive(page: Page, reply?: Post) {
  await mockAPI(page);
  const saved = review(item.content_text, 2);
  Object.assign(saved.fact_check!, {
    claims: [{claim, verdict: 'supported', explanation: 'The review relied on the approved plan.', source_urls: [source]}],
    sources: [{url: source, title: 'Library board minutes'}],
    evidence_quotes: [{claim_index: 0, source_url: source, quote: passage}],
    screenshot_transcripts: [{image_index: 1, text: 'The [unclear] agreed on the plan.', speaker: null, uncertain: true}],
  });
  await page.route('**/api/editorial/posts/410', route => route.fulfill({json: {item, review: saved}}));
  if (reply) await page.route('**/api/editorial/posts/410/comments/' + reply.id, route => route.fulfill({
    json: {item: reply, parent: item, review: review(reply.content_text)},
  }));
}

const panel = (page: Page) => page.getByRole('region', {name: 'Second analysis', exact: true});
const toggle = (page: Page) => page.getByRole('button', {name: 'Second analysis', exact: true});
const opener = (page: Page) => page.getByRole('button', {name: 'Review & sources', exact: true});
const reviewDetails = (page: Page) => page.getByRole('dialog').getByText('Review details', {exact: true});

test('a saved critique, its cited evidence and active reviewer checks are available only inside review details', async ({page}, testInfo) => {
  await archive(page);
  if (testInfo.project.name === 'mobile') {
    await page.setViewportSize({width: 320, height: 700});
    await page.emulateMedia({colorScheme: 'dark'});
  }
  const requests: string[] = [];
  let active = ['source_scope'];
  await page.route('**/api/editorial/posts/410/second-analysis', route => {
    requests.push(route.request().method());
    return route.fulfill({json: ready(fullReport, active)});
  });
  await page.goto('/#post-410');
  await expect(opener(page)).toBeVisible();
  await expect(toggle(page)).toHaveCount(0);
  await expect(page.getByTestId('post-card')).not.toContainText(fullReport.findings[0].title);
  await opener(page).click();
  await expect(toggle(page)).toBeHidden();
  await reviewDetails(page).press('Enter');
  await expect(toggle(page)).toHaveAttribute('aria-expanded', 'false');
  const sources = page.getByRole('dialog').getByRole('region', {name: 'Sources'});
  await expect(sources.getByRole('listitem')).toHaveCount(1);
  expect(requests).toEqual([]);
  await toggle(page).press('Enter');
  const detail = panel(page);
  const gaps = detail.getByRole('region', {name: 'Omissions and evidence gaps'});
  await expect(gaps).toContainText('Supported by evidence · Original review');
  await expect(gaps.locator('blockquote')).toHaveText([claim, passage]);
  await expect(gaps.getByText('records.example.org', {exact: true})).toBeVisible();
  await expect(sources.getByRole('link', {name: 'Library board minutes'})).toHaveAttribute('href', source);
  await expect(sources.getByRole('link', {name: 'budget.example.org'})).toHaveAttribute('href', budget);
  await expect(sources.getByRole('listitem')).toHaveCount(2);
  await expect(gaps).toContainText(fullReport.findings[0].alternative_reading);
  const harm = detail.getByRole('region', {name: 'Missed rhetoric and harm'});
  await expect(harm).toContainText('Possible interpretation · Attribution uncertain');
  await expect(harm).toContainText(fullReport.findings[1].explanation);
  await expect(harm.locator('blockquote')).toHaveCount(0);
  await expect(detail).not.toContainText(/transcript|The \[unclear\] agreed on the plan/i);
  await expect(detail.getByRole('region', {name: 'Counterreadings'})).toContainText('Post text · @library_reader');
  await expect(detail.getByRole('region', {name: 'Limits of this analysis'})).toContainText('unsure of some wording in an image');
  await expect(detail.locator('time')).toHaveAttribute('datetime', fullReport.checked_at);
  const checks = detail.getByRole('region', {name: 'Future reviewer checks'}).getByRole('listitem');
  await expect(checks.first()).toContainText(fullReport.reviewer_checks[0].instruction);
  await expect(checks.first()).toContainText('Active for future reviews');
  await expect(checks.last()).toContainText('Suggested only');
  await checks.first().getByRole('button', {name: /Evidence for this check/}).click();
  await expect(gaps.getByRole('heading', {name: fullReport.findings[0].title})).toBeFocused();
  expect(await detail.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
  expect((await toggle(page).boundingBox())!.height).toBeGreaterThanOrEqual(44);
  expect(requests).toEqual(['GET']);
  await toggle(page).evaluate(button => button.scrollIntoView({block: 'start'}));
  await page.getByRole('dialog').screenshot({path: testInfo.outputPath('second-analysis.png')});
  await page.keyboard.press('Escape');
  await expect(opener(page)).toBeFocused();
  await expect(toggle(page)).toHaveCount(0);
  active = ['source_scope', 'counterevidence'];
  await opener(page).click();
  await reviewDetails(page).click();
  await toggle(page).click();
  await expect(checks.last()).toContainText('Active for future reviews');
  expect(requests).toEqual(['GET', 'GET']);
});

test('opening a reply starts one analysis across a close and reopen, then polls its own thread for completion', async ({page}) => {
  const reply = fixtureComment(7);
  await archive(page, reply);
  let release!: () => void;
  const accepted = new Promise<void>(resolve => { release = resolve; });
  const calls: {method: string; path: string; body: string | null}[] = [];
  let saved = false;
  await page.route('**/api/**/second-analysis', async route => {
    const request = route.request();
    calls.push({method: request.method(), path: new URL(request.url()).pathname, body: request.postData()});
    if (request.method() === 'POST') {
      await accepted;
      saved = true;
      return route.fulfill({json: processing});
    }
    return route.fulfill({json: saved ? ready(emptyReport) : available});
  });
  await page.goto('/#post-410/comment-807');
  await opener(page).click();
  await expect(page.getByRole('dialog')).toHaveAccessibleName('Review & sources');
  await expect(page.getByRole('dialog')).toHaveAccessibleDescription(/Reply by @reader8/);
  await reviewDetails(page).click();
  await toggle(page).click();
  await expect.poll(() => calls.map(call => call.method)).toEqual(['GET', 'POST']);
  await expect(panel(page).getByRole('status')).toHaveText('Preparing the second analysis…');
  await page.getByRole('button', {name: 'Close review'}).click();
  await opener(page).click();
  await reviewDetails(page).click();
  await toggle(page).click();
  await expect.poll(() => calls.map(call => call.method)).toEqual(['GET', 'POST', 'GET']);
  release();
  await expect(panel(page)).toContainText('The second reviewer found no material issues with the original review in the saved evidence.');
  await expect(panel(page)).toContainText('No new checks proposed.');
  await expect(panel(page).getByRole('region', {name: 'Missed rhetoric and harm'})).toHaveCount(0);
  expect(calls.map(call => call.method)).toEqual(['GET', 'POST', 'GET', 'GET']);
  expect(calls.every(call => call.path === '/api/editorial/posts/410/comments/807/second-analysis')).toBe(true);
  expect(calls.find(call => call.method === 'POST')?.body).toBe('{}');
});

test('a late lookup from a closed reply cannot start work or replace its parent’s report', async ({page}) => {
  const reply = fixtureComment(7);
  await archive(page, reply);
  let release!: () => void;
  const waitForReply = new Promise<void>(resolve => { release = resolve; });
  const calls: string[] = [];
  await page.route('**/api/**/second-analysis', async route => {
    const path = new URL(route.request().url()).pathname;
    calls.push(route.request().method() + ' ' + path);
    if (path.includes('/comments/')) {
      await waitForReply;
      return route.fulfill({json: available});
    }
    return route.fulfill({json: ready(fullReport, ['source_scope'])});
  });
  await page.goto('/#post-410/comment-807');
  await opener(page).click();
  await reviewDetails(page).click();
  await toggle(page).click();
  await expect.poll(() => calls).toEqual(['GET /api/editorial/posts/410/comments/807/second-analysis']);
  await page.getByRole('button', {name: 'Close review'}).click();
  await page.getByRole('link', {name: 'Parent post', exact: true}).click();
  await opener(page).click();
  await reviewDetails(page).click();
  await toggle(page).click();
  const finding = panel(page).getByRole('heading', {name: fullReport.findings[0].title});
  await expect(finding).toBeVisible();
  const response = page.waitForResponse('**/comments/807/second-analysis');
  release();
  await (await response).finished();
  await expect(finding).toBeVisible();
  expect(calls).toEqual(['GET /api/editorial/posts/410/comments/807/second-analysis', 'GET /api/editorial/posts/410/second-analysis']);
});

test('a failed report preserves the original review and allows an explicit retry after the provider cooldown', async ({page}) => {
  await archive(page);
  await page.clock.install();
  const calls: string[] = [];
  let cooldown = 60;
  await page.route('**/api/editorial/posts/410/second-analysis', route => {
    calls.push(route.request().method());
    return route.fulfill({json: route.request().method() === 'GET'
      ? {...available, error_code: 'review_openai_rate_limited', retry_after_seconds: cooldown}
      : ready({...emptyReport, limitations: ['At least one attached image has no saved transcript.']})});
  });
  await page.goto('/#post-410?review=overview');
  await reviewDetails(page).click();
  await toggle(page).click();
  const detail = panel(page);
  const retry = detail.getByRole('button', {name: 'Try again'});
  await expect(detail.getByRole('status')).toContainText('The second reviewer has reached its request limit.');
  await expect(detail.getByRole('status').locator('time')).toBeVisible();
  await expect(retry).toBeDisabled();
  await expect(detail).not.toContainText('no material issues');
  await expect(page.getByRole('dialog').locator('#review-facts')).toContainText('The review relied on the approved plan.', {useInnerText: true});
  expect(calls).toEqual(['GET']);
  cooldown = 0;
  await page.clock.fastForward(60_100);
  await expect(retry).toBeEnabled();
  await retry.click();
  await expect(detail).toContainText('no material issues with the original review');
  await expect(detail).toContainText('Text from at least one image was unavailable for this analysis.');
  expect(calls).toEqual(['GET', 'GET', 'POST']);
});

test('a long-running analysis offers a read-only status check and waits for an explicit restart after a failure', async ({page}) => {
  await archive(page);
  const calls: string[] = [];
  await page.route('**/api/editorial/posts/410/second-analysis', route => {
    calls.push(route.request().method());
    const result = calls.length === 1 ? {...processing, retry_after_seconds: 300} :
      route.request().method() === 'GET' ? {...available, error_code: 'agent_invalid_response'} : ready(emptyReport);
    return route.fulfill({json: result});
  });
  await page.goto('/#post-410?review=overview');
  await reviewDetails(page).click();
  await toggle(page).click();
  const detail = panel(page);
  await expect(detail.getByRole('status')).toHaveText('The second analysis is still in progress.');
  await detail.getByRole('button', {name: 'Check status'}).click();
  await expect(detail.getByRole('status')).toHaveText('The second reviewer could not produce a verified report.');
  expect(calls).toEqual(['GET', 'GET']);
  await detail.getByRole('button', {name: 'Try again'}).click();
  await expect(detail).toContainText('no material issues with the original review');
  expect(calls).toEqual(['GET', 'GET', 'GET', 'POST']);
});

test('an unavailable archive record leaves the original fact check usable and recovers from a later saved report', async ({page}) => {
  await archive(page);
  const calls: string[] = [];
  await page.route('**/api/editorial/posts/410/second-analysis', route => {
    calls.push(route.request().method());
    return calls.length === 1 ? route.fulfill({status: 404, json: {detail: {code: 'post_not_found'}}}) : route.fulfill({json: ready(emptyReport)});
  });
  await page.goto('/#post-410?review=overview');
  await reviewDetails(page).click();
  await toggle(page).click();
  await expect(panel(page).getByRole('status')).toHaveText('The second reviewer needs a published review for this item.');
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('#review-facts')).toContainText('The review relied on the approved plan.', {useInnerText: true});
  await panel(page).getByRole('button', {name: 'Try again'}).press('Enter');
  await expect(toggle(page)).toBeFocused();
  await expect(panel(page)).toContainText('no material issues with the original review');
  expect(calls).toEqual(['GET', 'GET']);
});
