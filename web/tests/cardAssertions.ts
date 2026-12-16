import {expect, type Locator} from '@playwright/test';

export async function expectCardRatings(card: Locator, score: string, verdict: string, visibleMetrics = [score]) {
  await expect(card.getByTestId('harm-meter')).toHaveCount(1);
  await expect(card.getByTestId('harm-meter')).toContainText(score);
  const ratings = card.getByRole('group', {name: 'Harm and factuality ratings'});
  await expect(ratings.getByTestId('harm-meter')).toHaveAccessibleName(new RegExp(`Factuality: ${verdict}`));
  if (verdict === 'Supported') {
    await expect(ratings.locator('.card-fact-trigger')).toHaveCount(0);
    await expect(card.getByText('Supported', {exact: true})).toHaveCount(0);
  } else {
    await expect(ratings.locator('.fact-badge')).toHaveText(verdict);
    const factuality = card.getByRole('button', {name: `Factuality: ${verdict}. View fact check and sources`});
    await expect(factuality).toBeVisible();
    await expect(factuality).toContainText(verdict, {useInnerText: true});
  }
  const numbers = (await card.innerText()).match(/\b\d+\s*\/\s*(?:60|100)\b/g) || [];
  expect(numbers).toEqual(visibleMetrics);
  await expect(card.getByTestId('actual-truth')).toHaveCount(0);
  await expect(card.locator('[lang="la"], .claim-tally, .rank-targets, .rank-standing, .editorial-tags, .card-reading')).toHaveCount(0);
  await expect(card.locator('summary')).toHaveCount(0);
  await expect(card.getByText(/^(Why it ranked|Full context|Attachments and context|Targets|The Actual Truth|Framing|Resolution)$/i)).toHaveCount(0);
}

export async function expectCardTeaching(card: Locator, quote: string, reference: string, url: string, judgement: string) {
  const teaching = card.getByTestId('ranked-teaching');
  await expect(teaching.getByRole('heading')).toHaveText('The Bible says...');
  await expect(teaching.locator('.bible-judgement strong')).toHaveText(judgement.toUpperCase());
  await expect(teaching.locator('q')).toHaveText(quote);
  await expect(teaching.locator('q')).toHaveAttribute('cite', url);
  await expect(teaching.getByRole('link')).toHaveText(reference);
  await expect(teaching.getByRole('link')).toHaveAttribute('href', url);
  const visible = (await teaching.innerText()).replace(/\s+/g, ' ').trim();
  expect(visible).toBe(`The Bible says... Judgement: ${judgement.toUpperCase()} ${quote} ${reference}`);
}
