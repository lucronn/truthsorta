import { expect, test } from '@playwright/test';
import { scriptureExcerpt, scripturePassage } from '../src/scriptureExcerpts';
import { mockAPI, posts, review } from './fixtures';

test('each contextual reading quotes the credited WEB verse and links to that verse', () => {
  const examples = [
    ['James 2:8–9', 'James 2:9', 'JAS02', 9, 'if you show partiality, you commit sin'],
    ['2 Timothy 1:7', '2 Timothy 1:7', '2TI01', 7, 'For God didn’t give us a spirit of fear, but of power, love, and self-control.'],
    ['1 Thessalonians 5:21', '1 Thessalonians 5:21', '1TH05', 21, 'Test all things, and hold firmly that which is good.'],
    ['John 7:24', 'John 7:24', 'JHN07', 24, 'Don’t judge according to appearance, but judge righteous judgment.'],
    ['1 Corinthians 4:5', '1 Corinthians 4:5', '1CO04', 5, 'judge nothing before the time, until the Lord comes'],
    ['Romans 12:15', 'Romans 12:15', 'ROM12', 15, 'Weep with those who weep.'],
    ['Romans 12:17', 'Romans 12:17', 'ROM12', 17, 'Repay no one evil for evil.'],
    ['Matthew 5:9', 'Matthew 5:9', 'MAT05', 9, 'Blessed are the peacemakers, for they shall be called children of God.'],
  ] as const;
  for (const [reference, label, chapter, number, quote] of examples) {
    expect(scriptureExcerpt(reference)).toEqual({label, quote, url: `https://ebible.org/eng-web/${chapter}.htm#V${number}`});
    expect(scripturePassage(reference)?.verses.find(verse => verse.number === number)?.text).toContain(quote);
  }
  expect(scripturePassage('James 2:8–9')?.verses.map(verse => verse.number)).toEqual([8, 9]);
});

test('the compact card and expanded teaching lead with the same contextual reading', async ({page}) => {
  const assessed = review(posts[0].content_text);
  const source = 'https://example.org/assessment';
  assessed.christlike = {verdict: 'in_tension', rubric_version: 'christian-alignment-v6', signals: [
    {source: 'reviewed_claim', trait: 'truthful_speech', direction: 'clashes', behavior: 'An assertion contradicted by evidence',
      excerpt: 'The scientific report was withdrawn.', application: 'The report remains available.',
      scripture: {reference: 'Ephesians 4:25', teaching: 'Speak truthfully.', url: 'https://ebible.org/eng-web/EPH04.htm#V25'}},
    {source: 'text', trait: 'truthful_speech', direction: 'clashes', behavior: 'Giving a source a meaning it does not support',
      excerpt: 'The agency withdrew its climate science.', application: 'The revision changed one scenario. The assessment remains in force.',
      scripture: {reference: '1 Thessalonians 5:21', teaching: 'Test what you hear.', url: 'https://ebible.org/eng-web/1TH05.htm#V21'},
      fact_source_url: source},
  ]};
  await mockAPI(page, {savedReads: true, savedReviews: {'501': assessed}});
  await page.goto('/');
  const first = page.getByTestId('post-card').first();
  const verse = 'Test all things, and hold firmly that which is good.';
  const card = first.getByTestId('ranked-teaching');
  await expect(card.locator('q')).toHaveText(verse);
  await expect(card.getByRole('link', {name: '1 Thessalonians 5:21'})).toHaveAttribute('href', 'https://ebible.org/eng-web/1TH05.htm#V21');
  await first.getByTestId('harm-meter').click();
  const details = page.getByRole('dialog').getByTestId('christian-alignment');
  await expect(details.locator('summary q')).toHaveText(verse);
  await details.locator('summary').click();
  const reading = details.locator('.christian-observations > li').first();
  await expect(reading.getByRole('heading')).toHaveText('Giving a source a meaning it does not support');
  await expect(reading.getByText('World English Bible Classic')).toBeVisible();
  await expect(reading.locator('.christian-evidence blockquote')).toHaveText('The agency withdrew its climate science.');
  await expect(reading.getByRole('link', {name: 'Evidence from the fact check'})).toHaveAttribute('href', source);
});
