import { expect, test } from '@playwright/test';
import { expectCardJudgement } from './cardAssertions';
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
    ['Matthew 25:35', 'Matthew 25:35', 'MAT25', 35, 'I was a stranger and you took me in.'],
    ['Ezekiel 18:20', 'Ezekiel 18:20', 'EZK18', 20, 'The son shall not bear the iniquity of the father, neither shall the father bear the iniquity of the son.'],
    ['Deuteronomy 24:17', 'Deuteronomy 24:17', 'DEU24', 17, 'You shall not deprive the foreigner or the fatherless of justice'],
    ['Matthew 5:22', 'Matthew 5:22', 'MAT05', 22, 'Whoever says, ‘You fool!’ will be in danger of the fire of Gehenna.'],
    ['Proverbs 15:1', 'Proverbs 15:1', 'PRO15', 1, 'A gentle answer turns away wrath, but a harsh word stirs up anger.'],
    ['Exodus 23:1', 'Exodus 23:1', 'EXO23', 1, 'You shall not spread a false report.'],
    ['Proverbs 15:22', 'Proverbs 15:22', 'PRO15', 22, 'Where there is no counsel, plans fail; but in a multitude of counselors they are established.'],
    ['Proverbs 11:14', 'Proverbs 11:14', 'PRO11', 14, 'Where there is no wise guidance, the nation falls, but in the multitude of counselors there is victory.'],
    ['Proverbs 27:2', 'Proverbs 27:2', 'PRO27', 2, 'Let another man praise you, and not your own mouth; a stranger, and not your own lips.'],
    ['Proverbs 16:18', 'Proverbs 16:18', 'PRO16', 18, 'Pride goes before destruction, and an arrogant spirit before a fall.'],
    ['Proverbs 14:31', 'Proverbs 14:31', 'PRO14', 31, 'He who oppresses the poor shows contempt for his Maker, but he who is kind to the needy honors him.'],
    ['Luke 3:11', 'Luke 3:11', 'LUK03', 11, 'He who has two coats, let him give to him who has none.'],
    ['Proverbs 18:13', 'Proverbs 18:13', 'PRO18', 13, 'He who answers before he hears, that is folly and shame to him.'],
  ] as const;
  for (const [reference, label, chapter, number, quote] of examples) {
    expect(scriptureExcerpt(reference)).toEqual({label, quote, url: `https://ebible.org/eng-web/${chapter}.htm#V${number}`});
    expect(scripturePassage(reference)?.verses.find(verse => verse.number === number)?.text).toContain(quote);
  }
  expect(scripturePassage('James 2:8–9')?.verses.map(verse => verse.number)).toEqual([8, 9]);
});

test('a mixed card opens its primary comparison directly and a neutral card keeps its explanation in the full review', async ({page, isMobile}) => {
  const mixed = review(posts[0].content_text);
  const neutral = review(posts[1].content_text);
  mixed.christlike = {verdict: 'mixed', rubric_version: 'christian-alignment-v7', signals: [
    {trait: 'humility', behavior: 'Taking personal credit', direction: 'clashes', source: 'text',
      excerpt: 'I alone deserve all the credit.', application: 'The writer claims personal credit.',
      scripture: {reference: 'Proverbs 27:2', teaching: 'Leave praise to others.', url: 'https://ebible.org/eng-web/PRO27.htm#V2'}},
    {trait: 'care_for_vulnerable', behavior: 'Meeting a concrete need', direction: 'supports', source: 'text', primary: true,
      excerpt: 'Bring a coat for each family.', conduct: 'The writer asks for coats for the families.',
      application: 'The writer asks for coats for the families. John calls on people to share what they have.',
      scripture: {reference: 'Luke 3:11', teaching: 'Share clothing and food.', url: 'https://ebible.org/eng-web/LUK03.htm#V11'}},
  ]};
  neutral.christlike = {verdict: 'unclear', signals: [], rubric_version: 'christian-alignment-v7'};
  await mockAPI(page, {savedReads: true, savedReviews: {'501': mixed, '500': neutral}});
  await page.goto('/');
  const [first, second] = [0, 1].map(index => page.getByTestId('post-card').nth(index));
  const teaching = first.getByTestId('ranked-teaching');
  await expectCardJudgement(first, 'MIXED');
  await expect(teaching).not.toContainText('The writer asks for coats for the families.');
  await expect(teaching.locator('q')).toHaveText('He who has two coats, let him give to him who has none.');
  await expect(teaching.getByRole('link')).toHaveCount(1);
  await expect(teaching.getByRole('link', {name: 'Luke 3:11'})).toHaveAttribute('href', 'https://ebible.org/eng-web/LUK03.htm#V11');
  const judgement = first.getByRole('button', {name: /Biblical judgement: MIXED/});
  const box = await judgement.boundingBox();
  expect(box!.width).toBeGreaterThanOrEqual(44);
  expect(box!.height).toBeGreaterThanOrEqual(44);
  if (isMobile) {
    await judgement.tap({position: {x: 5, y: 8}});
  } else {
    await judgement.hover();
    await expect(page.getByRole('tooltip')).toContainText('The writer asks for coats for the families.');
    await judgement.press('Enter');
  }
  const dialog = page.getByRole('dialog');
  await expect(page).toHaveURL(/#post-501\?review=judgement$/);
  await expect(dialog).toHaveCount(1);
  const comparison = dialog.locator('.review-appendix[open] .christian-alignment[open]');
  await expect(comparison.locator('summary')).toBeFocused();
  await expect(comparison.locator('.christian-scripture strong').first()).toHaveText('Luke 3:11');
  await expect(comparison.locator('.christian-verse-text').first()).toBeInViewport();
  await expect(page.getByRole('tooltip')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(judgement).toBeFocused();
  await expect(second.getByTestId('ranked-teaching')).toHaveCount(0);
  await expect(second.locator('.bible-judgement')).toHaveCount(0);
  await second.getByRole('button', {name: 'Review & sources'}).click();
  await expect(dialog.getByTestId('christian-alignment')).toBeHidden();
  await dialog.locator('.review-appendix > summary').click();
  await expect(dialog.getByTestId('christian-alignment')).toContainText('No clear comparison');
});

test('only a verified verse can appear on a card, including a compatible saved fallback', async ({page}) => {
  const source = posts[0];
  const unlisted = review(source.content_text);
  const observation = {
    trait: 'truthful_speech' as const, direction: 'supports' as const, source: 'text' as const,
    behavior: 'Checking the record', excerpt: 'Apollo 11 landed humans on the Moon in July 1969.',
    application: 'The saved review credits the writer for checking the historical date.',
    scripture: {reference: 'Unlisted passage', teaching: 'A reviewer paraphrase that must never be quoted as scripture.', url: 'https://example.org/unlisted'},
  };
  unlisted.christlike = {verdict: 'aligns', rubric_version: 'fixture', signals: [
    {...observation, primary: true},
    {...observation, direction: 'clashes', behavior: 'A counterpoint in the saved review',
      application: 'This secondary observation conflicts with the primary judgement.',
      scripture: {reference: 'Exodus 23:1', teaching: 'Avoid false reports.', url: 'https://ebible.org/eng-web/EXO23.htm#V1'}},
  ]};
  const fallback = review(posts[1].content_text, 1);
  fallback.christlike = {...unlisted.christlike, signals: [
    {...observation, primary: true},
    {...observation, scripture: {reference: '1 Thessalonians 5:21', teaching: 'Test things carefully.', url: 'https://example.org/legacy'}},
  ]};
  await mockAPI(page, {savedReads: true, savedReviews: {'501': unlisted, '500': fallback}});
  await page.goto('/');
  const unsupported = page.locator('#post-501');
  await expect(unsupported.getByTestId('harm-meter')).toBeVisible();
  await expect(unsupported.getByTestId('ranked-teaching')).toHaveCount(0);
  await expect(unsupported.locator('.bible-judgement')).toHaveCount(0);
  await expect(unsupported).not.toContainText(/The Bible says|Judgement:|Unlisted passage|reviewer paraphrase/);
  const fallbackCard = page.locator('#post-500');
  const supported = fallbackCard.getByTestId('ranked-teaching');
  await expect(supported.locator('q')).toHaveText('Test all things, and hold firmly that which is good.');
  await expect(supported.getByRole('link')).toHaveCount(1);
  await expect(supported.getByRole('link', {name: '1 Thessalonians 5:21'})).toHaveAttribute('href', 'https://ebible.org/eng-web/1TH05.htm#V21');
  await expectCardJudgement(fallbackCard, 'AMEN');
  await expect(supported).not.toContainText(observation.application);
  await expect(supported).not.toContainText(observation.scripture.teaching);
  await fallbackCard.getByRole('button', {name: /Biblical judgement: AMEN/}).click();
  await expect(page.locator('dialog .christian-alignment[open] .christian-scripture strong').first()).toHaveText('1 Thessalonians 5:21');
  await page.getByRole('button', {name: 'Close review'}).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await unsupported.getByRole('button', {name: 'Review & sources'}).click();
  const dialog = page.getByRole('dialog');
  await dialog.locator('.review-appendix > summary').click();
  const full = dialog.getByTestId('christian-alignment');
  await full.locator('summary').click();
  const reading = full.locator('.christian-observations > li').filter({has: page.getByText(observation.scripture.reference, {exact:true})});
  await expect(dialog.getByRole('region', {name: 'Sources', exact:true}).getByRole('link', {name: observation.scripture.reference})).toHaveAttribute('href', observation.scripture.url);
  await expect(reading.getByText(observation.application, {exact: true})).toBeVisible();
  await expect(reading.getByText('Teaching summary · ' + observation.scripture.teaching)).toBeVisible();
  await expect(reading.locator('q, .christian-verse-text')).toHaveCount(0);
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
  const dialog = page.getByRole('dialog');
  const details = dialog.getByTestId('christian-alignment');
  await expect(details).toBeHidden();
  await dialog.getByText('Review details', {exact: true}).click();
  await expect(details.locator('summary q')).toHaveText(verse);
  await details.locator('summary').click();
  const reading = details.locator('.christian-observations > li').first();
  await expect(reading.getByRole('heading')).toHaveText('Giving a source a meaning it does not support');
  await expect(reading.getByText('World English Bible Classic')).toBeVisible();
  await expect(reading.locator('.christian-evidence blockquote')).toHaveText('The agency withdrew its climate science.');
  const list = page.getByRole('dialog').getByRole('region', {name: 'Sources', exact:true});
  const cited = list.getByRole('link', {name: 'example.org', exact:true});
  await expect(cited).toHaveAttribute('href', source);
  await expect(list.getByRole('link', {name: '1 Thessalonians 5:21'})).toHaveAttribute('href', 'https://ebible.org/eng-web/1TH05.htm#V21');
  await cited.focus();
  await expect(cited).toBeInViewport();
});
