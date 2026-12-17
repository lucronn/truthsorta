import { test, expect, type Page } from '@playwright/test';
import { enableReaderFeatures, mockAPI, posts, review } from './fixtures';
import type { FactReview, HarmComposition, HarmFinding, Rankings } from '../src/types';

const source = 'https://sources.example/bridge';
const bridge = 'The bridge cost 12 million.';
const insult = 'You are a worthless fool.';
const unresolved = 'The mayor secretly stole the funds.';
const overlap = 'The mayor is a parasite who stole 12 million.';
const possible = 'Those invaders are replacing us.';
const original = `[LAYOUT FIXTURE] ${bridge} ${insult}\n\n${unresolved} ${overlap} ${possible}`;
const finding = (excerpt: string, category: string, status: 'identified' | 'possible' = 'identified'): HarmFinding => ({excerpt, category, status, evidence_from: 'text', target: 'Fictional fixture target', explanation: `Finding for this passage: ${category}.`, confidence: 'medium', source_urls: [`https://sources.example/${category}`], claim_indices: [], intent_evidence: null, campaign_scope: null});

async function setupRanking(page: Page, text = original, adjust?: (fact: FactReview, composition: HarmComposition) => void) {
  const stats = await mockAPI(page);
  const item = {...posts[0], content_text: text};
  const result = review(text, 0, 'mixed');
  const fact = result.fact_check!;
  fact.summary = 'Whole-item summary should not appear in passage details.';
  fact.explanation = 'Whole-item explanation should not appear in passage details.';
  fact.claims = [
    {claim: bridge, verdict: 'disputed', explanation: 'The documented cost differs from this assertion.', source_urls: [source]},
    {claim: unresolved, verdict: 'unverifiable', explanation: 'The saved evidence does not resolve this allegation.', source_urls: []},
    {claim: overlap, verdict: 'disputed', explanation: 'The allegation is contradicted by the cited record.', source_urls: [source]},
  ];
  fact.claim_research = [{claim_index: 1, status: 'inconclusive', query: 'Public records', sources_reviewed: 1}];
  fact.content_harm.level = 'high';
  fact.content_harm.findings = [finding(insult,'harassment'), finding(overlap,'dehumanization'), finding(possible,'dog_whistle','possible')];
  fact.sources = [{url:source,title:'Bridge cost record'}, {url:'https://sources.example/harassment',title:'Abuse context'}, {url:'https://sources.example/dehumanization',title:'Dehumanization context'}];
  adjust?.(fact, result.harm_composition!);
  const row = {rank:1, item, parent:null, review:result, factuality_points:30,disputed_claims:2,mixed_claims:0,unverified_claims:1,harmful_comments:1,avatar_available:false};
  const data: Rankings = {untruthful_posts:[row],harmful_posts:[row],commenters:[{...row,item:{...item,id:'800',account:{acct:'fixture_commenter',display_name:'Fixture commenter'}},parent:posts[0]}],
    coverage:{posts_observed:1,posts_reviewed:1,comments_observed:1,comments_reviewed:1,excluded_reviews:0,harmful_commenters:1,oldest_post:null,newest_post:null},
    generated_at:'2026-11-27T12:00:00Z',scope:'Saved fixtures only.',methodology:{untruthful:'Saved factual concerns.',harmful:'Saved harm.',commenters:'Saved comments.'}};
  await page.route('**/api/rankings',route=>route.fulfill({json:data}));
  await page.goto('/#top20');
  return stats;
}

test('a passage ends with its cited documents, matching findings and saved excerpts', async ({page}) => {
  const urls = [source, ...['budget', 'board', 'audit'].map(id => 'https://sources.example/' + id)];
  await setupRanking(page, original, fact => {
    fact.sources = [...urls.map((url, index) => ({url, title: `Source document ${index + 1}`})),
      {url: 'https://sources.example/unrelated', title: 'Retrieved but uncited'}];
    fact.claims[0].source_urls = [urls[0], urls[1], urls[2], urls[1] + '?utm_source=search'];
    fact.content_harm.findings = [{...finding(bridge, 'misinformation'), source_urls: [urls[0], urls[1], urls[3]], claim_indices: [0]}];
    fact.evidence_quotes = [
      {claim_index: 0, source_url: urls[0] + '#table', quote: 'Table of bridge costs.'},
      {claim_index: 0, source_url: urls[0] + '#table', quote: 'Table of bridge costs.'},
      {claim_index: 2, source_url: urls[0], quote: 'A different passage from the same record.'},
    ];
  });
  const mark = page.getByTestId('ranked-card').getByTestId('passage-highlight').filter({hasText: bridge}).getByRole('button');
  await mark.press('Enter');
  const dialog = page.getByRole('dialog', {name: 'Review & sources'});
  const sources = dialog.getByRole('region', {name: 'Sources', exact: true});
  await expect(sources).toHaveCount(1);
  expect(await sources.evaluate(el => el.nextElementSibling === null)).toBe(true);
  const links = sources.getByRole('link');
  await expect(links).toHaveCount(4);
  expect(new Set(await links.evaluateAll(nodes => nodes.map(node => (node as HTMLAnchorElement).href))).size).toBe(4);
  expect(await links.evaluateAll(nodes => nodes.every(node => node.getBoundingClientRect().height >= 44))).toBe(true);
  await expect(dialog.locator('.source-refs:visible')).toHaveCount(0);
  await expect(sources).not.toContainText('Retrieved but uncited');
  const row = sources.getByRole('listitem').filter({has: page.getByRole('link', {name: 'Source document 1', exact: true})});
  const notes = sources.getByRole('button', {name: '1 excerpt', exact: true});
  await expect(notes).toHaveAttribute('aria-expanded', 'false');
  await expect(row).not.toContainText('Claim 1');
  const excerpt = row.getByRole('blockquote');
  await expect(excerpt).toBeHidden();
  await notes.press('Enter');
  await expect(row).toContainText('Claim 1');
  await expect(row).toContainText('Finding (misinformation)');
  await expect(excerpt).toHaveText('Table of bridge costs.');
  await expect(row.getByRole('link', {name: 'Open cited section'})).toHaveAttribute('href', urls[0] + '#table');
  await expect(sources).not.toContainText('A different passage from the same record.');
  await page.keyboard.press('Escape');
  await expect(mark).toBeFocused();
});

test('the bibliography distinguishes exact original statements, reporting and independently addressed records', async ({page}) => {
  const entries = [
    {url: 'https://www.wwno.org/news/fixture-record', title: 'District results in the public ledger'},
    {url: 'https://trumpstruth.org/statuses/12345', title: 'Donald J. Trump: ' + bridge},
    {url: 'https://truthsocial.com/@realDonaldTrump/posts/501', title: 'The original post'},
    {url: 'https://trumpstruth.org/collections/12345', title: 'Collection page'},
    {url: 'https://trumpstruth.org.sources.example/statuses/12345', title: 'Separate host'},
    {url: 'https://records.example/app#/record/1', title: 'First hosted record'},
    {url: 'https://records.example/app#/record/2', title: 'Second hosted record'},
    {url: 'https://records.example/document?id=1', title: 'First edition'},
    {url: 'https://records.example/document?id=2', title: 'Second edition'},
    {url: 'https://truthsocial.com/@reader/posts/823', title: 'A reader quotes the same bridge figure'},
    {url: 'https://trumpstruth.org/statuses/43210', title: 'Another archived statement about the bridge'},
  ];
  await setupRanking(page, original, fact => {
    fact.sources = [...entries, {url: 'https://unused.example/', title: 'Unused search result'}];
    fact.claims[0].source_urls = [...entries.map(entry => entry.url), 'javascript:alert(1)'];
    fact.claims[2].source_urls = [];
    fact.content_harm.findings = [];
    fact.evidence_quotes = [0, 1, 9].map(index => ({claim_index: 0, source_url: entries[index].url, quote: bridge}));
    fact.evidence_quotes.push({claim_index: 0, source_url: entries[10].url, quote: 'Wording from another announcement.'});
  });
  await page.getByTestId('ranked-card').getByRole('button', {name: 'Review & sources', exact: true}).click();
  const sources = page.getByRole('dialog').getByRole('region', {name: 'Sources', exact: true});
  await expect(sources.getByRole('link')).toHaveText(entries.map((entry, index) => index === 1 ? 'Original statement' : entry.title));
  const archive = sources.getByRole('link', {name: 'Original statement', exact: true});
  await expect(archive).toHaveAttribute('title', entries[1].title);
  await expect(archive).toHaveAccessibleDescription(/Trump’s Truth · Wording only/);
  await expect(archive).not.toHaveAccessibleDescription(/Original statement/);
  await expect(sources.getByRole('link', {name: entries[0].title})).toHaveAccessibleDescription(/WWNO/);
  for (const title of ['The original post', entries[9].title, entries[10].title]) {
    await expect(sources.getByRole('link', {name: title})).toHaveAccessibleDescription(/Original statement \(wording only\)/);
  }
  for (const title of [entries[0].title, 'Collection page', 'Separate host']) {
    await expect(sources.getByRole('link', {name: title})).not.toHaveAccessibleDescription(/Original statement/);
  }
  for (const {title, url} of entries.slice(5)) {
    await expect(sources.getByRole('link', {name: title})).toHaveAttribute('href', url);
  }
  await expect(sources).not.toContainText('Unused search result');
});

test('a legacy source list stays with the whole review when it has no passage citations', async ({page}) => {
  await mockAPI(page);
  const item = {...posts[0], content_text: original};
  const saved = review(original);
  const fact = saved.fact_check!;
  fact.claim_research = [];
  fact.evidence_quotes = [];
  fact.claims = [{claim: bridge, verdict: 'supported', explanation: 'The saved record gives the total.', source_urls: []}];
  fact.content_harm.findings = [{...finding(insult, 'harassment'), source_urls: []}];
  fact.sources = [{url: source, title: 'Legacy bridge record'}];
  await page.route('**/api/editorial/posts/501', route => route.fulfill({json: {item, review: saved}}));
  await page.goto('/#post-501');
  const card = page.getByTestId('post-card');
  await card.getByRole('button', {name: 'Review & sources', exact: true}).click();
  const sources = page.getByRole('dialog').getByRole('region', {name: 'Sources', exact: true});
  await expect(sources.getByRole('link', {name: 'Legacy bridge record'})).toHaveAttribute('href', source);
  await page.keyboard.press('Escape');
  await card.getByTestId('passage-highlight').filter({hasText: insult}).getByRole('button').press('Enter');
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(sources).toHaveCount(0);
});

test('a shared reply passage survives reload and switches scope in the same report', async ({page}) => {
  const stats = await mockAPI(page);
  const item = {...posts[0], id: '947', account: {acct: 'fixture_reader'}, content_text: bridge + ' ' + insult};
  const result = review(item.content_text, 0, 'disputed');
  Object.assign(result.fact_check!, {claims: [{claim: bridge, verdict: 'disputed', explanation: 'The ledger gives a different cost.', source_urls: [source]}],
    sources: [{url: source, title: 'Bridge cost record'}]});
  result.fact_check!.content_harm.findings = [finding(insult, 'harassment')];
  await page.route('**/api/editorial/posts/501/comments/947', route => route.fulfill({json: {item, parent: posts[0], review: result}}));
  const path = '/#post-501/comment-947';
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'share', {value: async ({url}: ShareData) => {
      document.body.dataset.sharedReview = url;
    }});
  });
  await page.goto(path + '?review=overview&passage=text-0');
  await page.reload();
  const report = page.getByRole('dialog', {name: 'Review & sources'});
  await expect(report).toHaveAccessibleDescription(/Reply by @fixture_reader/);
  await expect(report.locator('.selected-passage')).toHaveText('CLAIM: ' + bridge);
  const share = report.getByRole('button', {name: 'Share review'});
  await share.click();
  await expect(page.locator('body')).toHaveAttribute('data-shared-review', page.url());
  await expect(report.getByRole('link', {name: 'Bridge cost record'})).toHaveCount(1);
  await expect(report.locator('.passage-finding')).toHaveCount(0);
  const shell = await report.elementHandle();
  await report.getByRole('button', {name: 'Whole review'}).click();
  await expect(page).toHaveURL(/comment-947\?review=overview$/);
  await share.click();
  await expect(page.locator('body')).toHaveAttribute('data-shared-review', page.url());
  await report.locator('.review-appendix > summary').click();
  await report.locator('.original-item > summary').click();
  await report.getByRole('button', {name: new RegExp(insult)}).press('Enter');
  await expect(report.locator('.selected-passage')).toHaveText(insult);
  await expect(report.getByRole('link', {name: 'Bridge cost record'})).toHaveCount(0);
  await expect(page.locator('dialog[open]')).toHaveCount(1);
  expect(await shell!.evaluate(element => document.querySelector('dialog[open]') === element)).toBe(true);
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(/#post-501\/comment-947$/);
  await expect(report).toHaveCount(0);
  await page.goto(path + '?review=overview&passage=text-999999');
  await expect(report.getByRole('status').filter({hasText: 'passage has changed'})).toBeVisible();
  await expect(report.getByRole('article', {name: 'The Actual Truth', exact: true})).toBeVisible();
  expect(stats.batchCalls).toBe(0);
  expect(stats.reviews).toEqual([]);
});

test('saved transcript links open the full review without exposing image text', async ({page}) => {
  const item = {...posts[1], content_text: ''};
  const saved = review('', 1, 'disputed');
  saved.has_post_claim = true;
  saved.fact_check!.claims[0].claim = 'The writer claims that Apollo 11 landed in 1970.';
  saved.fact_check!.screenshot_transcripts = [{image_index: 0, speaker: '@writer',
    text: 'Apollo 11 landed in 1970. Additional screenshot text.', uncertain: false}];
  const stats = await mockAPI(page);
  await page.route('**/api/editorial/posts/500', route => route.fulfill({json: {item, review: saved}}));
  await page.goto('/#post-500?review=overview&passage=transcript-0-0');
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByTestId('actual-truth')).toContainText(saved.fact_check!.claims[0].claim);
  await expect(dialog.getByRole('link', {name: 'Apollo 11 — NASA'})).toBeVisible();
  await expect(dialog.locator('.selected-passage, .claim-quote')).toHaveCount(0);
  await expect(dialog).not.toContainText('passage has changed');
  await dialog.locator('.review-appendix > summary').click();
  await expect(dialog.getByRole('figure', {name: 'Image 1'})).toBeVisible();
  await expect(dialog).not.toContainText(/transcript|@writer|Additional screenshot text/i);
  expect(stats.reviews).toEqual([]);
});

test('attachments keep the correct image, speaker, wording and uncertain transcription together when enabled', async ({page}) => {
  await enableReaderFeatures(page, {showImageTranscripts: true});
  const img = (id: string) => ({type: 'image', id, url: `https://fixtures.invalid/${id}.svg`});
  const item = {...posts[0], media_attachments: [img('a'), {type: 'video', url: 'https://fixtures.invalid/movie'}, img('b'),
    {...img('c'), description: 'A handwritten account'}, img('d')]};
  const saved = review(item.content_text, 4);
  saved.fact_check!.screenshot_transcripts = [3, 1, 2, 0].map(i => ({image_index: i, speaker: i === 2 ? null : '@writer',
    text: i === 2 ? 'The signed figure is [unclear].' : `Wording for image ${i + 1}.`, uncertain: i === 2}));
  await mockAPI(page);
  await page.route('**/api/editorial/posts/501', route => route.fulfill({json: {item, review: saved}}));
  await page.goto('/#post-501');
  const third = page.getByRole('figure', {name: 'Image 3', exact: true});
  await expect(third.getByRole('link')).toHaveAccessibleName('Open full-size image 3 · A handwritten account');
  await expect(third.getByRole('link')).toHaveAttribute('href', 'https://fixtures.invalid/c.svg');
  const toggle = third.getByText('Image 3 transcript', {exact: true});
  await toggle.press('Enter');
  await expect(third.getByRole('blockquote')).toHaveText('The signed figure is [unclear].');
  await expect(third.getByText('Some text is uncertain')).toBeVisible();
  await expect(third.getByText('Speaker not visible', {exact: true})).toBeVisible();
  await expect(third).not.toContainText('Wording for image');
  await expect(page.getByRole('figure', {name: 'Image 4', exact: true}).locator('details')).not.toHaveAttribute('open');
});

test('contextual corrections name their sources and show only evidence for the selected passage', async ({page}, info) => {
  const framing = 'The passage presents one cost as covering the bridge. It does not specify the comparison period.';
  const agency = {publisher: 'City Finance Department', verb: 'reported' as const, topic: '',
    fact: 'that the 2024 ledger covers the first phase.', source_url: source, title: 'City capital ledger'};
  const inspector = {publisher: 'City Inspector General', verb: 'documented' as const, topic: 'Inspection scope',
    fact: 'that the initial estimate omitted inspection.', source_url: 'https://sources.example/audit', title: 'Capital project audit'};
  await setupRanking(page, original, fact => {
    fact.claims[0].explanation = 'Search: Verify estimated bridge cost';
    fact.claim_research = [...(fact.claim_research || []), {claim_index: 0, status: 'concluded', sources_reviewed: 3, query: 'City capital ledger 2024',
      scope: {claim_index: 0, metric: 'capital cost', group: 'the bridge', timeframe: null, premise: framing,
        baseline_query: 'City capital ledger 2024', counter_query: 'Bridge inspector general appropriation audit'},
      rebuttal: {status: 'disputed_context', framing, baseline: agency, counter_context: [inspector,
        {...inspector, topic: 'Second phase', fact: 'that the project required another appropriation.'}]}}];
  });
  const mark = page.getByTestId('ranked-card').getByTestId('passage-highlight').filter({hasText: bridge});
  if (info.project.name === 'mobile') await mark.tap();
  else await mark.getByRole('button').press('Enter');
  const dialog = page.getByRole('dialog', {name: 'Review & sources', exact: true});
  await expect(dialog.getByText('Disputed · Context missing', {exact: true})).toBeVisible();
  await expect(dialog.getByRole('heading', {name: 'Framing'})).toBeVisible();
  await expect(dialog.getByText(framing, {exact: true})).toBeVisible();
  await expect(dialog.getByRole('heading', {name: 'Correction to this passage'})).toBeVisible();
  await expect(dialog.getByText('City Finance Department reported that the 2024 ledger covers the first phase.')).toBeVisible();
  await expect(dialog.locator('.contextual-rebuttal li strong')).toHaveText(['Inspection scope', 'Second phase']);
  await expect(dialog.getByRole('link')).toHaveText(['City capital ledger', 'Capital project audit']);
  await expect(dialog.getByText(/Search:|Abuse context/)).toHaveCount(0);
  await dialog.locator('.review-appendix > summary').click();
  const details = dialog.locator('.passage-search-details');
  await expect(details).not.toHaveAttribute('open');
  await expect(dialog.getByText('City capital ledger 2024', {exact: true})).toBeHidden();
  if (info.project.name === 'mobile') await details.locator('summary').tap();
  else await details.locator('summary').press('Enter');
  await expect(details.locator('dd')).toHaveText(['City capital ledger 2024', 'Bridge inspector general appropriation audit', '3']);
  await expect(details.getByText('Bridge inspector general appropriation audit')).toBeVisible();
});

test('passage hover and tap expose only matched evidence and keep original wording intact', async ({page}, info) => {
  const stats = await setupRanking(page);
  const card = page.getByTestId('ranked-card');
  const marks = card.getByTestId('passage-highlight');
  await expect(marks).toHaveCount(5);
  expect(await card.locator('.original-text').textContent()).toBe(original);
  const first = marks.filter({hasText:bridge});
  const second = marks.filter({hasText:insult});
  const firstControl = first.getByRole('button');
  await expect(firstControl).toHaveAttribute('aria-haspopup', 'dialog');
  await expect(first).toHaveAttribute('data-kinds','misinfo');
  await expect(second).toHaveAttribute('data-kinds','harassment');
  const tint = (el: Element) => getComputedStyle(el.closest('.passage-pill')!).backgroundColor;
  expect(await first.evaluate(tint)).toBe(await second.evaluate(tint));
  const bar = (el: Element) => getComputedStyle(el.closest('.passage-pill')!).borderInlineStartColor;
  expect(await first.evaluate(bar)).not.toBe(await second.evaluate(bar));
  for (const mark of await card.getByTestId('passage-pill').all()) {
    await expect(mark).toHaveCSS('display', 'inline-block');
    await expect(mark).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(mark).not.toHaveCSS('box-shadow', /none|inset/);
    expect(await mark.evaluate(el => parseFloat(getComputedStyle(el).borderRadius))).toBeGreaterThanOrEqual(12);
  }
  await expect(card.locator('.annotation-key')).toHaveCount(0);
  if (info.project.name === 'desktop') {
    await first.scrollIntoViewIfNeeded();
    const word = await firstControl.evaluate(control => {
      const node = control.firstChild as Text;
      const index = node.data.indexOf('bridge');
      const range = document.createRange();
      range.setStart(node, index);
      range.setEnd(node, index + 'bridge'.length);
      const rect = range.getBoundingClientRect();
      return { left: rect.left + 0.25, right: rect.right - 0.25, y: rect.y + rect.height / 2 };
    });
    await page.mouse.move(word.left, word.y);
    await page.mouse.down();
    await page.mouse.move(word.right, word.y, {steps: 10});
    await page.mouse.up();
    expect(await page.evaluate(() => window.getSelection()?.toString())).toBe('bridge');
    await expect(page.getByRole('dialog', {name:'Review & sources', exact:true})).toHaveCount(0);
    await page.evaluate(() => window.getSelection()?.removeAllRanges());
    await page.mouse.move(0, 0);
    await first.hover();
    const preview = page.getByRole('complementary',{name:'Passage preview',exact:true});
    await expect(preview).toBeVisible();
    await expect(preview).toContainText('The documented cost differs from this assertion.');
    await expect(preview.getByRole('link')).toHaveCount(0);
    await expect(preview.getByText('Abuse context')).toHaveCount(0);
    await expect(preview.getByText('Whole-item summary should not appear in passage details.')).toHaveCount(0);
    await preview.hover();
    await page.waitForTimeout(300);
    await expect(preview).toBeVisible();
    await preview.getByRole('button',{name:'Review & sources'}).click();
  } else await first.tap();
  const dialog = page.getByRole('dialog',{name:'Review & sources',exact:true});
  await expect(dialog.locator('.selected-passage > span')).toHaveText(`[LAYOUT FIXTURE] ${bridge}`);
  await expect(dialog.getByRole('link',{name:'Bridge cost record'})).toBeVisible();
  await expect(dialog.locator('.passage-finding')).toHaveCount(0);
  await expect(dialog).not.toContainText('Whole-item');
  await expect(dialog.getByText('Abuse context')).toHaveCount(0);
  const close = dialog.getByRole('button',{name:'Close review'});
  await expect(close).toBeFocused();
  await close.press('Shift+Tab');
  const share = dialog.getByRole('button', {name: /Copy review link|Share review/});
  await expect(share).toBeFocused();
  await share.press('Shift+Tab');
  await expect(dialog.getByRole('region', {name: 'Sources', exact: true}).getByRole('link', {name: 'Bridge cost record'})).toBeFocused();
  await page.keyboard.press('Tab'); await expect(share).toBeFocused();
  await page.keyboard.press('Tab'); await expect(close).toBeFocused();
  await page.screenshot({path:info.outputPath('scoped-passage-details.png')});
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0); await expect(firstControl).toBeFocused();
  if (info.project.name === 'desktop') {
    await second.hover();
    const preview = page.getByRole('complementary',{name:'Passage preview',exact:true});
    await expect(preview).toBeVisible();
    await preview.getByRole('button', {name: 'Review & sources'}).focus();
    await page.keyboard.press('Escape');
    await expect(preview).toHaveCount(0);
    await expect(second.getByRole('button')).toBeFocused();
  }
  await firstControl.focus(); await page.keyboard.press('Enter');
  await expect(dialog).toBeVisible();
  await page.mouse.click(1,1);
  await expect(dialog).toHaveCount(0); await expect(firstControl).toBeFocused();
  expect(stats.feedCalls).toBe(0); expect(stats.reviews).toHaveLength(0); expect(stats.batchCalls).toBe(0);
});

test('an overlapping harm finding keeps the unsupported claim grade and its evidence visible', async ({page}, info) => {
  const report = 'The audit identifies no recipient of the funds.';
  await setupRanking(page, original, (fact, composition) => {
    fact.claims[1].explanation = report;
    fact.content_harm.findings.push(finding(unresolved, 'harassment'));
    composition.claim_risks = [{claim_index: 1, editorial_label: 'unsupported', points: 8}];
  });
  const button = page.getByTestId('ranked-card').getByTestId('passage-highlight').filter({hasText: unresolved}).getByRole('button');
  await expect(button).toHaveAccessibleName(/harassment · Unsupported · 8\/30 risk/);
  if (info.project.name === 'desktop') {
    await button.hover();
    const preview = page.getByRole('complementary', {name: 'Passage preview'});
    await expect(preview).toContainText('Unsupported · 8/30 risk');
    await expect(preview).toContainText(report);
    await preview.getByRole('button', {name: 'Review & sources'}).click();
  } else await button.tap();
  const dialog = page.getByRole('dialog', {name: 'Review & sources'});
  await expect(dialog.locator('.passage-claim')).toContainText('Unsupported · 8/30 risk');
  await expect(dialog.locator('.passage-claim')).toContainText(report);
  await expect(dialog.locator('.passage-finding')).toContainText('harassment');
});

test('adjacent scored claims have separate outlines and progressively stronger glow', async ({page}) => {
  await setupRanking(page, bridge + ' ' + overlap, (fact, composition) => {
    fact.claims = [fact.claims[0], fact.claims[2]];
    fact.claim_research = [];
    fact.content_harm.findings = [];
    composition.contributions = [
      {claim_index: 1, verdict: 'disputed', base_points: 25, weight: 1, weighted_points: 25},
      {claim_index: 0, verdict: 'disputed', base_points: 5, weight: .5, weighted_points: 2.5},
    ];
  });
  const pills = page.getByTestId('ranked-card').getByTestId('passage-pill');
  await expect(pills).toHaveCount(2);
  const [low, high] = await pills.evaluateAll(nodes => nodes.map(el => {
    const style = getComputedStyle(el);
    const lengths = style.boxShadow.match(/[\d.]+px/g);
    return {blur: parseFloat(lengths?.[2] ?? ''), rect: el.getBoundingClientRect(), fragments: el.getClientRects().length};
  }));
  expect(high.blur).toBeGreaterThan(low.blur);
  expect(low.fragments).toBe(1);
  expect(high.fragments).toBe(1);
  expect(low.rect.right < high.rect.left || low.rect.bottom < high.rect.top).toBe(true);
});

test('uncertain and overlapping passages keep distinct labels, colors, sources and severity basis', async ({page}, info) => {
  await setupRanking(page);
  const card = page.getByTestId('ranked-card');
  const uncertain = card.getByTestId('passage-highlight').filter({hasText:unresolved});
  await expect(uncertain).toHaveAttribute('data-kinds','uncertain');
  await expect(uncertain).toHaveClass(/uncertain-passage/);
  await expect(card.getByTestId('passage-pill').filter({hasText:unresolved})).toHaveCSS('border-top-style', 'dashed');
  await uncertain.click();
  const dialog=page.getByRole('dialog',{name:'Review & sources',exact:true});
  await expect(dialog.locator('.passage-claim .claim-verdict')).toHaveText('Insufficient public data');
  await expect(dialog.locator('.passage-claim')).toHaveCount(1);
  await page.keyboard.press('Escape');
  const combined=card.getByTestId('passage-highlight').filter({hasText:overlap});
  await expect(combined).toHaveAttribute('data-kinds','hate misinfo');
  await combined.getByRole('button').focus(); await page.keyboard.press(' ');
  await expect(dialog.locator('.passage-finding')).toHaveCount(1);
  await expect(dialog.locator('.passage-claim')).toHaveCount(1);
  await expect(dialog.getByRole('link',{name:'Dehumanization context'})).toBeVisible();
  await expect(dialog.getByRole('link',{name:'Bridge cost record'})).toBeVisible();
  await dialog.locator('.review-appendix > summary').click();
  await dialog.locator('.passage-shading summary').click();
  await expect(dialog.getByText('Harm intensity reflects the item’s', {exact:false})).toBeVisible();
  await expect(dialog.getByText('high content-harm level',{exact:true})).toBeVisible();
  await page.keyboard.press('Escape');
  const tentative=card.getByTestId('passage-highlight').filter({hasText:possible});
  await expect(tentative).toHaveClass(/uncertain-passage/);
  await tentative.click();
  await expect(dialog.getByRole('heading', {name: 'Possible dog whistle'})).toBeVisible();
  await expect(dialog.locator('.passage-finding')).toContainText('medium confidence');
  expect(await dialog.locator('.scoped-review').evaluate(el=>el.scrollWidth<=el.clientWidth)).toBeTruthy();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();
  await page.screenshot({path:info.outputPath('possible-passage.png')});
  await dialog.getByRole('button',{name:'Close review'}).click();
  const openReview = card.getByRole('button', {name: 'Review & sources'});
  await openReview.click();
  const fullReview = page.getByRole('dialog', {name: 'Review & sources'});
  await fullReview.locator('.review-appendix > summary').click();
  const originalReview = fullReview.locator('.original-item');
  await originalReview.locator(':scope > summary').click();
  await originalReview.locator('.annotation-key summary').click();
  await expect(originalReview.getByText('Open a highlight to see every category that applies.',{exact:false})).toBeVisible();
  const embedded = originalReview.getByTestId('passage-highlight').filter({hasText: bridge}).getByRole('button');
  const shell = await fullReview.elementHandle();
  await embedded.press('Enter');
  await expect(page.locator('dialog[open]')).toHaveCount(1);
  expect(await shell!.evaluate(el => el === document.querySelector('dialog[open]'))).toBe(true);
  await expect(dialog.locator('.selected-passage')).toContainText(bridge);
  await expect(dialog.getByRole('link', {name: 'Bridge cost record'})).toHaveAttribute('href', source);
  await expect(dialog.getByRole('button', {name: 'Close review'})).toBeFocused();
  await dialog.getByRole('button', {name: 'Whole review'}).click();
  await expect(fullReview.getByRole('article', {name: 'The Actual Truth', exact: true})).toBeVisible();
  await expect(fullReview.locator('.selected-passage')).toHaveCount(0);
  expect(await shell!.evaluate(el => el === document.querySelector('dialog[open]'))).toBe(true);
  await page.keyboard.press('Escape');
  await expect(fullReview).toHaveCount(0);
  await expect(openReview).toBeFocused();
});

test('long ranked posts show the full original immediately and keep highlighted URLs independently usable', async ({page}) => {
  const linked = 'Read https://example.org/report for the bridge estimate.';
  const text = 'Routine planning notes are available. '.repeat(25)+linked;
  const stats = await setupRanking(page,text,fact=>{
    fact.claims=[{claim:linked,verdict:'mixed',explanation:'Context is missing.',source_urls:[source]}]; fact.content_harm.findings=[];
  });
  const card=page.getByTestId('ranked-card');
  const original = card.getByTestId('card-original');
  await expect(card.locator('.rank-reason')).toHaveCount(0);
  await expect(original.locator('.original-text')).toBeVisible();
  expect(await original.locator('.original-text').textContent()).toBe(text);
  await expect(original.getByRole('button',{name:'Read more',exact:true})).toHaveCount(0);
  await expect(card.locator('.original-text')).toHaveCount(1);
  await expect(card.getByTestId('passage-pill')).toHaveCount(1);
  const link=card.getByRole('link',{name:'https://example.org/report',exact:true});
  await expect(link).toHaveAttribute('href','https://example.org/report');
  expect(await link.evaluate(el=>!!el.closest('button,[role="button"]'))).toBe(false);
  await card.getByTestId('passage-highlight').last().getByRole('button').focus(); await page.keyboard.press('Enter');
  const dialog=page.getByRole('dialog',{name:'Review & sources',exact:true});
  await expect(dialog.locator('.selected-passage > span')).toHaveText(linked);
  await page.keyboard.press('Escape');
  expect(stats.batchCalls).toBe(0); expect(stats.reviews).toHaveLength(0);
});

test('four keyboard and touch ratings leave the editorial score and the feed filter in place', async ({page}, info) => {
  await enableReaderFeatures(page, {showCommunityRatings: true});
  await mockAPI(page, {savedReads: true});
  await page.goto('/');
  const activeTab = page.getByRole('tab', {selected: true});
  const card = page.getByTestId('post-card').first();
  await expect(card).toBeVisible();
  const ratings = card.getByRole('group', {name: 'Community harm rating'});
  const choice = ratings.getByRole('button', {name: 'Moderate'});
  await expect(ratings.getByRole('button')).toHaveCount(4);
  await choice.press('Space');
  await expect(choice).toHaveAttribute('aria-pressed', 'true');
  await expect(choice).toBeFocused();
  await expect(activeTab).toHaveAccessibleDescription('Filter: With claims');
  await expect(card.getByTestId('harm-meter')).toBeVisible();
  await expect(card.getByTestId('actual-truth')).toHaveCount(0);
  const comments = card.getByRole('button', {name: 'Show first 100 comments'});
  await expect(comments).toHaveAccessibleDescription('1,250 replies on Truth Social');
  for (const action of await card.locator('.post-actions button, .community-rating-options button').all()) {
    const size = (await action.boundingBox())!;
    expect(size.height).toBeGreaterThanOrEqual(44);
    expect(size.width).toBeGreaterThanOrEqual(44);
  }
  if (info.project.name === 'mobile') {
    await page.setViewportSize({width: 320, height: 640});
    await page.emulateMedia({colorScheme: 'dark', reducedMotion: 'reduce'});
    await choice.scrollIntoViewIfNeeded();
    await expect(choice).toBeInViewport();
    await ratings.screenshot({path: info.outputPath('community-rating-dark.png')});
    await page.addStyleTag({content: 'html { font-size: 200%; }'});
    await expect(ratings.getByRole('button', {name: 'High'})).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
});

test('a long archived post keeps its original intact and its full report and sources readable in Review', async ({page}) => {
  const text = [bridge, ...Array.from({length: 75}, (_, i) => `Meeting ${i + 1} covered the remaining work on the bridge.`)].join('\n\n');
  const item = {...posts[0], content_text: text};
  const result = review(bridge, 0, 'disputed');
  const fact = result.fact_check!;
  fact.sources = [{url: source, title: 'Bridge cost record'}];
  const explanation = [
    ...Array.from({length: 80}, (_, i) => `Phase ${i + 1} lists separate repair and inspection costs.`),
    'See the final ledger entry.',
  ].join(' ');
  fact.claims = [{claim: bridge, verdict: 'disputed', explanation, source_urls: [source]}];
  fact.content_harm.findings = [];
  await mockAPI(page, {savedReads: true, partial: true});
  await page.route('**/api/editorial/posts/501', route => route.fulfill({json: {item, review: result}}));
  await page.goto('/#post-501');
  const card = page.getByTestId('post-card');
  const original = card.getByTestId('card-original').locator('.original-text');
  await expect(original).toHaveText(text);
  await expect(card).not.toContainText('See the final ledger entry.');
  await expect(card.getByRole('link', {name: 'Bridge cost record'})).toHaveCount(0);
  const open = card.getByRole('button', {name: 'Review & sources'});
  await open.click();
  const dialog = page.getByRole('dialog');
  const report = dialog.getByRole('article', {name: 'The Actual Truth', exact: true});
  await expect(report).toContainText('Phase 1 lists separate repair and inspection costs.');
  await expect(report).not.toContainText('See the final ledger entry.');
  const citation = dialog.getByRole('link', {name: 'Bridge cost record'});
  await expect(citation).toHaveAttribute('href', source);
  await citation.focus();
  await expect(citation).toBeInViewport();
  expect(await dialog.locator('.dialog-body').evaluate(body => body.scrollWidth <= body.clientWidth)).toBeTruthy();
  await expect(report.getByRole('button', {name: /Claims and sources|Score breakdown/})).toHaveCount(0);
  await dialog.locator('.review-appendix > summary').click();
  await expect(dialog.locator('.article-claim-notes')).toContainText(explanation);
  await page.keyboard.press('Escape');
  await expect(open).toBeFocused();
});

test('feed, bookmarks, regular comments and ranked commenters use the same passage details', async ({page}) => {
  const stats=await mockAPI(page,{savedReads:true});
  await page.goto('/');
  const card=page.getByTestId('post-card').first();
  await expect(card.getByTestId('passage-highlight').first()).toBeVisible();
  await card.getByRole('button',{name:'Bookmark post',exact:true}).click();
  await page.getByRole('link',{name:'Bookmarks',exact:true}).filter({visible:true}).click();
  await expect(page.getByTestId('post-card').first().getByTestId('passage-highlight').first()).toBeVisible();
  await page.getByRole('link',{name:'Home',exact:true}).filter({visible:true}).click();
  await card.getByRole('button',{name:'Show first 100 comments'}).click();
  await expect(card.locator('.thread-heading h3 span')).toHaveText('100');
  const comment=card.getByTestId('comment').first();
  const text=await comment.locator('.original-text').textContent();
  const author=await comment.locator('.rank-author-meta a').textContent();
  const before={batch:stats.batchCalls,reviews:stats.reviews.length};
  await comment.getByTestId('passage-highlight').first().click();
  const dialog=page.getByRole('dialog',{name:'Review & sources',exact:true});
  await expect(dialog.locator('.selected-passage > span')).toHaveText(text!);
  await expect(dialog.locator('.selected-passage')).toHaveAccessibleName('Original wording · ' + author);
  await page.keyboard.press('Escape');
  expect(stats.batchCalls).toBe(before.batch); expect(stats.reviews).toHaveLength(before.reviews);
  const rankingStats=await setupRanking(page);
  await page.getByRole('tab',{name:'Commenters',exact:true}).click();
  await page.getByTestId('ranked-card').getByTestId('passage-highlight').filter({hasText:insult}).click();
  await expect(dialog.locator('.selected-passage > span')).toHaveText(insult);
  await expect(dialog.locator('.selected-passage')).toHaveAccessibleName('Original wording · @fixture_commenter');
  expect(rankingStats.batchCalls).toBe(0); expect(rankingStats.reviews).toHaveLength(0);
});

for (const punctuated of [true, false]) {
test(`a long ${punctuated ? 'reply' : 'sentence'} shows the complete original, early fact check and late harm together`, async ({page}) => {
  const threat = 'Someone should harm that reporter.';
  const background = punctuated ? 'The reply continues with background. ' : 'The reply continues with background ';
  const text = `${bridge} ${background.repeat(28)}${threat}`;
  const item = {id: '800', content_text: text, account: {acct: 'fixture_commenter'}, media_attachments: []};
  const result = review(text, 0, 'disputed');
  Object.assign(result.harm!, {score: 70, level: 'critical'});
  const fact = result.fact_check!;
  fact.claims = [{claim: bridge, verdict: 'disputed', explanation: 'Fixture finding.', source_urls: [source]}];
  fact.content_harm.findings = [finding(threat, 'incitement')];
  Object.assign(fact.content_harm, {score: 70, level: 'critical'});
  await mockAPI(page, {savedReads: true});
  await page.route('**/api/posts/501/review-candidates', route => route.fulfill({json: {
    post_id: '501', comments: [item], comments_total: 1, comments_fetched: 1, comments_returned: 1,
    comments_skipped: 0, comments_coverage: {complete: true, pages_fetched: 1, stop_reason: 'end'},
  }}));
  await page.route(/\/api\/reviews\/(batch|lookup)$/, route => {
    const {item_ids} = route.request().postDataJSON();
    return item_ids.includes('800') ? route.fulfill({json: {items: {'800': {status: 'done', result}}}}) : route.fallback();
  });
  await page.goto('/');
  await page.getByTestId('post-card').first().getByRole('button', {name: 'Show first 100 comments'}).click();
  const comment = page.getByTestId('comment');
  const harm = comment.getByTestId('passage-highlight').filter({hasText: threat});
  await expect(harm).toHaveAttribute('data-kinds', 'violence');
  await expect(comment.getByTestId('passage-highlight').filter({hasText: bridge})).toHaveAttribute('data-kinds', 'misinfo');
  await expect(comment.getByRole('button', { name: 'Read more' })).toHaveCount(0);
  await expect(comment.getByRole('button', { name: 'Share as image' })).toBeVisible();
  await expect(comment.locator('.original-text')).toHaveText(text);
  await expect(comment.getByTestId('passage-highlight')).toHaveCount(2);
});
}
