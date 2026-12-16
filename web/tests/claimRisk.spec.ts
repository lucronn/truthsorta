import { test, expect } from '@playwright/test';
import { claimExplanation, claimRiskLabel, claimTallies } from '../src/claimResearch';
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
  expect(factualityRating(posts[0], fact, result).label).toBe('3 unsupported');
});

test('both score buttons show claim counts only in the preview and full review', async ({page}, info) => {
  const result = review(posts[0].content_text);
  const fact = result.fact_check!;
  const verdicts = ['disputed', 'disputed', 'mixed', 'unverifiable', 'unverifiable', 'unverifiable', 'unverifiable', 'supported'] as const;
  fact.claims = verdicts.map((verdict, index) => ({...fact.claims[0], verdict, claim: 'Assertion ' + index}));
  result.harm_composition!.factuality_risk = 53;
  result.harm_composition!.claim_risks = [3, 4, 5, 6].map(claim_index => ({
    claim_index, points: claim_index === 6 ? 5 : 20, editorial_label: claim_index === 6 ? 'unsupported' : 'lie',
  }));
  const tally = '2 disputed · 1 mixed · 3 lies (editorial) · 1 unsupported · 1 supported';
  await mockAPI(page, {savedReads: true, savedReviews: {'501': result}});
  await page.goto('/');
  const card = page.locator('#post-501');
  const meter = card.getByTestId('harm-meter');
  await expect(meter).toBeVisible();
  const risk = card.locator('.card-fact-trigger');
  await expect(risk.locator('.rank-factuality-risk')).toHaveText('53/60');
  await expect(card).not.toContainText(tally);
  if (info.project.name === 'mobile') {
    await risk.tap();
  } else {
    await risk.hover();
    await expect(page.getByRole('tooltip')).toContainText(tally);
    await meter.hover();
    await expect(page.getByRole('tooltip')).toContainText(tally);
    await meter.click();
  }
  const dialog = page.getByRole('dialog', {name: 'Review & sources'});
  await expect(dialog.locator('.article-verdict')).toHaveAccessibleName(tally);
  await expect(dialog.locator('.claim-tally')).toBeHidden();
  await expect(dialog.locator('.review-appendix')).not.toHaveAttribute('open');
  await dialog.getByText('Review details', {exact: true}).click();
  const counts = dialog.getByRole('group', {name: 'Claim verdict summary'});
  await expect(counts.locator(':scope > span')).toHaveText(tally.split(' · '));
  await expect(dialog.getByRole('region', {name: 'Detailed harm score'})).not.toContainText('Factuality: ' + tally);
});

test('older unsupported scores recover the original claim points and a meaningful research limit', () => {
  const result = review(posts[0].content_text, 0, 'unverifiable');
  result.harm_composition!.contributions = [{claim_index: 0, verdict: 'unverifiable', base_points: 15, weight: .5, weighted_points: 7.5}];
  expect(claimRiskLabel(result, 0)).toBe('Unsupported · 15/30 risk');
  const claim = {...result.fact_check!.claims[0], explanation: 'Insufficient public data.'};
  const risk = {claim_index: 0, points: 15, editorial_label: 'unsupported' as const};
  const research = {...result.fact_check!.claim_research![0], sources_reviewed: 4};
  expect(claimExplanation(claim, research, risk)).toBe('None of the 4 sources reviewed established this claim.');
  expect(claimExplanation({...claim, explanation: 'The budget omits the cost.'}, undefined, risk)).toBe('The budget omits the cost.');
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
  await expect(dialog.locator('.article-claim-notes')).not.toContainText('20/30 risk');
  expect(await dialog.locator('.dialog-body').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
});
