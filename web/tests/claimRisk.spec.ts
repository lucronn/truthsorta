import { test, expect } from '@playwright/test';
import { claimRiskLabel, claimTallies } from '../src/claimResearch';
import { completedReview, factualityRating } from '../src/reviewStatus';
import { mockAPI, posts, review } from './fixtures';

test('each unsupported claim gets a risk score even when research is still open', () => {
  const result = review(posts[0].content_text, 0, 'unverifiable');
  const fact = result.fact_check!;
  fact.claims = [0, 1, 2].map(index => ({...fact.claims[0], claim: 'Claim ' + index}));
  fact.claim_research = [];
  expect(completedReview(result)).toBe(false);
  result.harm_composition!.claim_risks = [
    {claim_index: 0, editorial_label: 'unsupported', points: 5},
    {claim_index: 1, editorial_label: 'unsupported', points: 10},
  ];
  expect(completedReview(result)).toBe(false);
  result.harm_composition!.claim_risks.push({claim_index: 2, editorial_label: 'unsupported', points: 5});
  expect(completedReview(result)).toBe(true);
  expect(claimRiskLabel(result, 1)).toBe('Unsupported · 10/30 risk');
  expect(claimTallies(fact, result)).toEqual([{label: 'unsupported', verdict: 'unverifiable', indices: [0, 1, 2]}]);
  expect(factualityRating(posts[0], fact, false, result).label).toBe('3 unsupported');
});

test('a single editorial rating appears once in the article and preserves the research outcome', async ({page}) => {
  const item = {...posts[0], id: '87654', content_text: 'The bridge opened on Friday.'};
  const result = review(item.content_text, 0, 'unverifiable');
  result.has_scored_evidence = true;
  result.fact_check!.claims = [{claim: item.content_text, verdict: 'unverifiable', source_urls: [],
    explanation: 'The county records give no opening date.'}];
  Object.assign(result.harm!, {score: 48, level: 'high'});
  Object.assign(result.harm_composition!, {claim_risks: [{claim_index: 0, editorial_label: 'lie', points: 20}],
    policy_version: 'impact-v5', factuality_risk: 20, factuality_adjustment: 20, combined_score: 48,
    authority_adjustment: 16, basis: 'unverifiable', evidence_status: 'gaps', claim_indices: [0]});
  await mockAPI(page);
  await page.route('**/api/editorial/posts/' + item.id, route => route.fulfill({json: {item, review: result}}));
  await page.goto('/#post-' + item.id + '?review=overview');
  const dialog = page.getByRole('dialog', {name: 'Review & sources'});
  const article = dialog.locator('.review-article');
  await expect(article.getByText('Lie (editorial) · 20/30 risk', {exact: true})).toHaveCount(1);
  await expect(article).toContainText('48/100 · High harm');
  await expect(article).toContainText('The county records give no opening date.');
  await expect(dialog.locator('.review-appendix')).not.toHaveAttribute('open');
  await dialog.getByText('Review details', {exact: true}).click();
  await expect(dialog.locator('.article-claim-notes')).toContainText('Insufficient public data');
  expect(await dialog.locator('.dialog-body').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
});
