import {readFile} from 'node:fs/promises';
import {crc32} from 'node:zlib';
import {expect, test} from '@playwright/test';
import {enableReaderFeatures, mockAPI, posts, review} from './fixtures';
import {captureReceiptPaints, type RecordedWindow} from './receiptPaints';
import {announcement, announcementReview, announcementSource} from './fixtures/announcement';

const paragraphs = Array.from({length: 24}, (_, index) =>
  `Paragraph ${index + 1}  retains its spacing. The archived wording continues with a second sentence and a final detail.`);
const original = [...paragraphs, 'A long token ' + 'e\u0301'.repeat(130) + ' 👩‍🚀', 'This is the end of the complete original.'].join('\n\n');
test.use({timezoneId: 'America/New_York', locale: 'en-US'});
const item = {...posts[0], content_text: original, created_at: '2026-12-13T03:06:10.308Z'};

test('a long original downloads as complete numbered portrait PNGs with sources beside their evidence', async ({page}, info) => {
  const saved = review(original, 0, 'disputed');
  saved.christlike = {verdict: 'in_tension', rubric_version: 'fixture', signals: [{
    trait: 'truthful_speech', behavior: 'An assertion contradicted by evidence', direction: 'clashes', source: 'reviewed_claim',
    excerpt: 'Apollo 11 landed in 1970.', application: saved.fact_check!.claims[0].explanation,
    scripture: {reference: 'Ephesians 4:25', teaching: 'Speak truthfully.', url: 'https://example.org/scripture'},
  }]};
  await mockAPI(page);
  await page.route('**/api/editorial/posts/501', route => route.fulfill({json: {item, review: saved}}));
  await page.addInitScript(captureReceiptPaints);
  await page.goto('/#post-501');
  await expect(page.locator('.rank-author-meta time')).toHaveText('Dec 12, 2026');
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', {name: 'Share as image'}).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe('truthsorta-501.zip');
  await download.saveAs(info.outputPath('long-images.zip'));
  const zip = await readFile(info.outputPath('long-images.zip'));
  const end = zip.length - 22;
  expect(zip.readUInt32LE(end)).toBe(0x06054b50);
  const count = zip.readUInt16LE(end + 10);
  expect(count).toBeGreaterThan(1);
  let directory = zip.readUInt32LE(end + 16);
  for (let index = 0; index < count; index++) {
    expect(zip.readUInt32LE(directory)).toBe(0x02014b50);
    const nameLength = zip.readUInt16LE(directory + 28);
    const name = zip.subarray(directory + 46, directory + 46 + nameLength).toString();
    expect(name).toBe(`truthsorta-501-${String(index + 1).padStart(String(count).length, '0')}.png`);
    const header = zip.readUInt32LE(directory + 42);
    expect(zip.readUInt32LE(header)).toBe(0x04034b50);
    const data = header + 30 + zip.readUInt16LE(header + 26) + zip.readUInt16LE(header + 28);
    const png = zip.subarray(data, data + zip.readUInt32LE(directory + 20));
    expect(png.subarray(1, 4).toString()).toBe('PNG');
    expect(crc32(png)).toBe(zip.readUInt32LE(directory + 16));
    expect(png.readUInt32BE(16)).toBe(880);
    expect(png.readUInt32BE(20)).toBeLessThanOrEqual(1500);
    directory += 46 + nameLength + zip.readUInt16LE(directory + 30) + zip.readUInt16LE(directory + 32);
  }
  expect(directory).toBe(end);
  const paints = await page.evaluate(() => (window as RecordedWindow).receiptPaints);
  expect(paints.some(row => row.text === 'Dec 12, 2026')).toBe(true);
  expect(paints.some(row => row.text === '42/100 · Moderate')).toBe(true);
  expect(paints.some(row => row.text === 'Factuality risk 30/60 · Disputed')).toBe(true);
  const originalRows = paints.filter(row => row.size === 34);
  expect(originalRows.map(row => row.text).join('')).toBe(original.replaceAll('\n', ''));
  expect(originalRows.filter(row => row.text === '')).toHaveLength(paragraphs.length + 1);
  expect(paints.every(row => row.x >= 0 && row.x + row.width <= row.canvasWidth && row.y >= 0 && row.y + row.size <= row.canvasHeight)).toBe(true);
  const pages: string[][] = [[]];
  for (const row of paints) {
    pages.at(-1)!.push(row.text);
    if (/^\d+ \/ \d+$/.test(row.text)) pages.push([]);
  }
  expect(pages.pop()).toEqual([]);
  expect(pages).toHaveLength(count);
  const sourcePage = pages.find(rows => rows.some(line => line.includes('truthsocial.com/')));
  expect(sourcePage?.join('')).toContain('This is the end of the complete original.');
  const reviewPage = pages.find(rows => rows.includes('The Actual Truth'));
  for (const label of ['Apollo 11 — NASA', 'The Bible says...', 'Reprehensio', 'REBUKE', 'Ephesians 4:25 (WEB)', 'truthsorta.com/#post-501?review=overview']) {
    expect(reviewPage).toContain(label);
  }
  expect(reviewPage!.join(' ')).not.toContain('Judgement:');
  const [heading, latin, judgement] = paints.filter(row => ['The Bible says...', 'Reprehensio', 'REBUKE'].includes(row.text));
  expect(heading.y).toBe(judgement.y);
  expect(heading.x + heading.width).toBeLessThan(latin.x);
  expect(latin.x + latin.width).toBeLessThan(judgement.x);
  const afterVerse = reviewPage!.slice(reviewPage!.indexOf('Ephesians 4:25 (WEB)') + 1);
  expect(afterVerse).not.toContain(saved.fact_check!.claims[0].explanation);
  for (const pageLines of pages) {
    expect(pageLines).toContain('truthsorta.com/#post-501?review=overview');
    expect(pageLines.join(' ')).toContain(saved.fact_check!.claims[0].explanation);
    expect(pageLines.join(' ')).toContain('Apollo 11 — NASA');
    expect(pageLines.join(' ')).toContain('Factuality risk 30/60 · Disputed');
  }
});

test('all card entry points open the same article with its qualifications and single publication', async ({page}) => {
  const saved = announcementReview();
  await mockAPI(page);
  await page.route(`**/api/editorial/posts/${announcement.id}`, route => route.fulfill({json: {item: announcement, review: saved}}));
  await page.addInitScript(captureReceiptPaints);
  await page.goto(`/#post-${announcement.id}`);
  const rating = page.getByRole('button', {name: /^Factuality: Announcement corroborated/});
  await expect(rating).toHaveAccessibleName(/official change unverified/);
  await page.getByRole('button', {name: 'Review & sources'}).click();
  const dialog = page.getByRole('dialog');
  const article = dialog.getByTestId('actual-truth');
  const close = dialog.getByRole('button', {name: 'Close review'});
  const body = dialog.locator('.dialog-body');
  async function expectArticleStart() {
    await expect(close).toBeFocused();
    await expect(body).toHaveJSProperty('scrollTop', 0);
    await expect(dialog.locator('.review-appendix')).not.toHaveAttribute('open');
  }
  await expectArticleStart();
  await expect(article.getByRole('button', {name: /Claims and sources|Score breakdown/})).toHaveCount(0);
  await expect(article).toContainText('Announcement corroborated · official change unverified', {useInnerText: true});
  const findings = article.locator('.claim');
  for (const [index, claim] of saved.fact_check!.claims.entries()) {
    await expect(findings.nth(index)).toContainText(claim.explanation, {useInnerText: true});
  }
  await expect(findings.getByRole('button', {name: /Source \d+:/})).toHaveCount(0);
  const sources = dialog.getByRole('region', {name: 'Sources'});
  await expect(sources.getByRole('listitem')).toHaveCount(1);
  await expect(sources.getByRole('link', {name: announcementSource.title})).toHaveAttribute('href', announcementSource.url);
  await expect(dialog.getByRole('link', {name: announcementSource.title})).toHaveCount(1);
  const visibleReview = await body.innerText();
  await page.keyboard.press('Escape');
  for (const button of [rating, page.getByTestId('harm-meter')]) {
    await button.press('Enter');
    await expect(page).toHaveURL(`/#post-${announcement.id}?review=overview`);
    await expectArticleStart();
    await expect(body).toHaveText(visibleReview, {useInnerText: true});
    await page.keyboard.press('Escape');
    await expect(button).toBeFocused();
  }
  await page.goto(`/#post-${announcement.id}?review=facts`);
  await expectArticleStart();
  await expect(body).toHaveText(visibleReview, {useInnerText: true});
  await close.click();
  const downloaded = page.waitForEvent('download');
  await page.getByRole('button', {name: 'Share as image'}).click();
  await downloaded;
  const text = await page.evaluate(() => (window as RecordedWindow).receiptPaints.map(row => row.text).join(' ').replace(/\s+/g, ' '));
  expect(text).toContain('Announcement corroborated · official change unverified');
  for (const claim of saved.fact_check!.claims) expect(text).toContain(claim.explanation);
  expect(text).toContain(announcementSource.title);
  expect(text).toContain(`truthsorta.com/#post-${announcement.id}?review=overview`);
});

test('native sharing receives every PNG page and the editorial score after a community vote', async ({page}) => {
  await enableReaderFeatures(page, {showCommunityRatings: true});
  const saved = review(original, 0, 'disputed');
  saved.has_scored_evidence = true;
  saved.fact_check!.content_harm.findings = [];
  await mockAPI(page, {savedReads: true, savedReviews: {'501': saved}});
  await page.route('**/api/feed?limit=10', route => route.fulfill({json: {posts: [item], next_cursor: null}}));
  await page.addInitScript(captureReceiptPaints);
  await page.goto('/');
  const rating = page.locator('#post-501').getByRole('group', {name: 'Community harm rating'}).getByRole('button', {name: 'High'});
  await rating.click();
  await expect(rating).toHaveAttribute('aria-pressed', 'true');
  type SharingWindow = Window & {sharedNames?: string[]};
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'canShare', {value: (data: ShareData) => data.files?.every(file => file.type === 'image/png')});
    Object.defineProperty(navigator, 'share', {value: async (data: ShareData) => {
      (window as SharingWindow).sharedNames = data.files?.map(file => file.name);
    }});
  });
  await page.locator('#post-501').getByRole('button', {name: 'Share as image'}).click();
  await expect.poll(() => page.evaluate(() => (window as SharingWindow).sharedNames?.length ?? 0)).toBeGreaterThan(1);
  const {names, paints} = await page.evaluate(() => ({names: (window as SharingWindow).sharedNames!, paints: (window as RecordedWindow).receiptPaints}));
  expect(names).toEqual(names.map((_, index) => `truthsorta-501-${String(index + 1).padStart(String(names.length).length, '0')}.png`));
  expect(paints.filter(row => row.size === 34).map(row => row.text).join('')).toBe(original.replaceAll('\n', ''));
  expect(paints.some(row => /42\/100/.test(row.text))).toBe(true);
  expect(paints.map(row => row.text).join(' ')).toContain('Factuality risk 30/60 · Disputed');
  expect(paints.filter(row => row.text === 'truthsorta.com/#post-501?review=overview')).toHaveLength(names.length);
});

test('image receipts retain captions, scores and evidence while hiding transcripts and ratings', async ({page}) => {
  const image = {...posts[1], content_text: ''};
  const saved = review('', 1, 'disputed');
  saved.has_post_claim = true;
  saved.fact_check!.screenshot_transcripts = [{image_index: 0, speaker: '@archivist', text: original, uncertain: true}];
  saved.christlike = {verdict: 'in_tension', rubric_version: 'fixture', signals: [{
    trait: 'truthful_speech', behavior: 'An assertion contradicted by evidence', direction: 'clashes', source: 'reviewed_claim',
    excerpt: saved.fact_check!.claims[0].claim, application: saved.fact_check!.claims[0].explanation,
    scripture: {reference: 'Unlisted passage', teaching: 'A reviewer paraphrase.', url: 'https://example.org/scripture'},
  }]};
  await mockAPI(page, {savedReads: true, savedReviews: {[image.id]: saved}});
  await page.route('**/api/feed?limit=10', route => route.fulfill({json: {posts: [image], next_cursor: null}}));
  await page.addInitScript(captureReceiptPaints);
  for (const caption of ['', 'The original caption.']) {
    image.content_text = caption;
    await page.goto('/');
    const downloading = page.waitForEvent('download');
    await page.getByRole('button', {name: 'Share as image'}).click();
    expect((await downloading).suggestedFilename()).toBe('truthsorta-500.png');
    const text = await page.evaluate(() => (window as RecordedWindow).receiptPaints.map(row => row.text).join(' ').replace(/\s+/g, ' '));
    expect(text).toContain(caption || 'Media attachment. See the original post.');
    expect(text).toContain('42/100');
    expect(text).toContain('Apollo 11 — NASA');
    expect(text).not.toMatch(/The Bible says|reviewer paraphrase|Unlisted passage/);
    expect(text).not.toMatch(/transcript|@archivist|Paragraph 1|Some text is uncertain|Community harm rating|Rate the harm/i);
  }
});

test('image-only shares distinguish saved screenshot wording from the posting account and retain it after a vote', async ({page}) => {
  await enableReaderFeatures(page, {showImageTranscripts: true, showCommunityRatings: true});
  const image = {...posts[1], content_text: ''};
  const saved = review('', 1, 'disputed');
  saved.has_post_claim = true;
  const caption = 'The last word on this line is [unclear].';
  saved.fact_check!.screenshot_transcripts = [
    {image_index: 0, speaker: '@archivist', text: original, uncertain: true},
    {image_index: 0, speaker: null, text: caption, uncertain: true},
  ];
  await mockAPI(page, {savedReads: true, savedReviews: {[image.id]: saved}});
  await page.route('**/api/feed?limit=10', route => route.fulfill({json: {posts: [image], next_cursor: null}}));
  await page.addInitScript(captureReceiptPaints);
  await page.goto('/');
  async function exportImage() {
    await page.evaluate(() => { (window as RecordedWindow).receiptPaints.length = 0; });
    const downloading = page.waitForEvent('download');
    await page.getByRole('button', {name: 'Share as image'}).click();
    const download = await downloading;
    const paints = await page.evaluate(() => (window as RecordedWindow).receiptPaints);
    return {name: download.suggestedFilename(), paints, text: paints.map(row => row.text).join(' ').replace(/\s+/g, ' ')};
  }
  const reviewed = await exportImage();
  expect(reviewed.name).toBe('truthsorta-500.zip');
  expect(reviewed.paints.filter(row => row.size === 34).map(row => row.text).join('')).toBe(original.replaceAll('\n', ''));
  expect(reviewed.paints.filter(row => row.text === 'Image 1 · Screenshot transcript · @archivist').length).toBeGreaterThan(1);
  expect(reviewed.text).toContain('Screenshot transcript · Speaker not visible');
  expect(reviewed.text).toContain('Some text is uncertain');
  expect(reviewed.text).toContain(caption);
  expect(reviewed.text).toContain('@realDonaldTrump');
  const vote = page.getByRole('group', {name: 'Community harm rating'}).getByRole('button', {name: 'None'});
  await vote.click();
  await expect(vote).toHaveAttribute('aria-pressed', 'true');
  const rated = await exportImage();
  expect(rated.name).toBe(reviewed.name);
  expect(rated.text).toBe(reviewed.text);
  saved.fact_check!.screenshot_transcripts = [];
  await page.reload();
  await expect(vote).toHaveAttribute('aria-pressed', 'true');
  const withoutTranscript = await exportImage();
  expect(withoutTranscript.name).toBe('truthsorta-500.png');
  expect(withoutTranscript.text).toContain('Media attachment. See the original post.');
  expect(withoutTranscript.text).toContain('Limited assessment');
  expect(withoutTranscript.text).not.toContain('Screenshot transcript');
});
