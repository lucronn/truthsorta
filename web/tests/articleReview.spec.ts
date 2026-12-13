import { test, expect } from '@playwright/test';
import { mockAPI, posts, review } from './fixtures';

test('an archived election review gives the verdict, exact words and independent reporting once', async ({page}) => {
  const first = 'Congratulations to Gabe Firment and Blake Miguez on their Big Wins in Louisiana tonight.';
  const text = first + ' So proud of them — They will be fantastic new Members of Congress!';
  const item = {...posts[0], id: '117776788377315874', content_text: text + ' President DONALD J. TRUMP'};
  const assertion = 'Trump implies that Gabe Firment and Blake Miguez each won a congressional race in Louisiana on the night referenced in the post.';
  const statement = 'https://www.trumpstruth.org/statuses/43945';
  const archiveTitle = 'Donald J. Trump: Congratulations to Gabe Firment and Blake Miguez on their Big Wins in Louisiana';
  const wwno = 'https://www.wwno.org/2026-12-12/state-sen-blake-miguez-wins-6th-congressional-district-runoff';
  const report = 'Independent reporting says Miguez won Louisiana’s 6th Congressional District and Firment won the 5th on December 12, the night of Trump’s post.';
  const result = review(text);
  Object.assign(result.harm!, {score: 0, level: 'none', categories: []});
  Object.assign(result.content_harm!, {score: 0, level: 'none', categories: []});
  Object.assign(result.harm_composition!, {content_score: 0, combined_score: 0});
  const fact = result.fact_check!;
  Object.assign(fact.content_harm, {score: 0, level: 'none', categories: [], findings: [], limitations: []});
  Object.assign(fact, {summary: report, claims: [{claim: assertion, explanation: report, verdict: 'supported', source_urls: [wwno, statement]}],
    sources: [{url: wwno, title: 'State Sen. Blake Miguez wins 6th Congressional District runoff'}, {url: statement, title: archiveTitle}],
    evidence_quotes: [{claim_index: 0, source_url: statement, quote: text}, {claim_index: 0, source_url: wwno, quote: 'Rep. Gabe Firment, who was also elected to Louisiana’s 5th District on Saturday'}]});
  const stats = await mockAPI(page);
  await page.route('**/api/editorial/posts/' + item.id, route => route.fulfill({json: {item, review: result}}));
  await page.goto('/#post-' + item.id + '?review=overview');
  const dialog = page.getByRole('dialog', {name: 'Review & sources'});
  const article = dialog.getByRole('article', {name: 'The Actual Truth', exact: true});
  await expect(article).toBeVisible();
  await expect(article).toContainText('Supported');
  await expect(article).toContainText('0/100 · Minimal harm');
  await expect(article.locator('.claim-quote span')).toHaveText(first);
  await expect(article.locator('p').filter({hasText: 'WWNO reported'})).toHaveCount(1);
  await expect(article).not.toContainText(/Trump implies|Why this verdict|Evidence passages|Checked|Independent reporting/);
  await expect(article.locator('sup, a[href]')).toHaveCount(0);
  const notes = dialog.locator('.review-appendix');
  await expect(notes).not.toHaveAttribute('open');
  const sources = dialog.getByRole('region', {name: 'Sources', exact: true});
  await expect(sources).toHaveCount(1);
  await expect(sources.locator('a.source-document')).toHaveCount(2);
  expect(await sources.evaluate(node => node.nextElementSibling)).toBeNull();
  const original = sources.getByRole('link', {name: 'Original statement', exact: true});
  await expect(original).toHaveAttribute('href', statement);
  await expect(original).toHaveAttribute('title', archiveTitle);
  await notes.locator(':scope > summary').click();
  await expect(notes).toContainText(assertion);
  expect(stats.reviews).toEqual([]);
});
