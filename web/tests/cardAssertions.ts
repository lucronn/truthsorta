import {expect, type Locator} from '@playwright/test';

export async function expectCardRatings(card: Locator, score: string, verdict: string, risk?: string) {
  const ratings = card.getByRole('group', {name: 'Harm and factuality ratings'});
  const harm = ratings.getByTestId('harm-meter');
  await expect(harm.locator('.rank-score-value')).toHaveText(score);
  const factuality = ratings.locator('.card-fact-trigger');
  await expect(factuality).toBeVisible();
  await expect(factuality).toHaveAccessibleName(new RegExp(`^Factuality: ${verdict}\\.`));
  if (risk) {
    await expect(factuality.locator('.rank-factuality-risk')).toHaveText(risk);
    await expect(factuality).toContainText('Factuality risk');
    await expect(ratings).not.toContainText(verdict);
  } else {
    await expect(factuality.locator('.rank-factuality-risk')).toHaveCount(0);
    await expect(factuality).toContainText(verdict);
  }
  const numbers = (await ratings.innerText()).match(/\b\d+\s*\/\s*(?:60|100)\b/g) || [];
  expect(numbers).toEqual(risk ? [score, risk] : [score]);
  await expect(card.getByTestId('actual-truth')).toHaveCount(0);
  await expect(card.locator('[lang="la"], .claim-tally, .rank-targets, .rank-standing, .editorial-tags, .card-reading')).toHaveCount(0);
  await expect(card.locator('summary')).toHaveCount(0);
  await expect(card.getByText(/^(Why it ranked|Full context|Attachments and context|Targets|The Actual Truth|Framing|Resolution)$/i)).toHaveCount(0);
}

export async function expectCardJudgement(card: Locator, judgement: string) {
  const verdict = judgement.toUpperCase();
  const label = card.locator('.rank-comment-header .bible-judgement strong');
  await expect(label).toBeVisible();
  await expect(label).toHaveText(verdict);
  await expect(label).toHaveAttribute('data-verdict', verdict);
  await expect(card.locator('.bible-judgement')).toHaveCount(1);
  await expect(card).not.toContainText('Judgement:', {useInnerText: true});
}

export async function expectCardTeaching(card: Locator, quote: string, reference: string, url: string, judgement: string) {
  await expectCardJudgement(card, judgement);
  const teaching = card.getByTestId('ranked-teaching');
  await expect(teaching.getByRole('heading')).toHaveText('The Bible says...');
  await expect(teaching.locator('.bible-judgement')).toHaveCount(0);
  await expect(teaching.locator('q')).toHaveText(quote);
  await expect(teaching.locator('q')).toHaveAttribute('cite', url);
  await expect(teaching.getByRole('link')).toHaveText(reference);
  await expect(teaching.getByRole('link')).toHaveAttribute('href', url);
  const visible = (await teaching.innerText()).replace(/\s+/g, ' ').trim();
  expect(visible).toBe(`The Bible says... ${reference} ${quote}`);
}
