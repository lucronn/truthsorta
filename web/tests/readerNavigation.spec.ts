import { expect, test, type Locator } from '@playwright/test';
import { enableReaderFeatures, fixtureComment, mockAPI, posts, review, selectFeedFilter } from './fixtures';

test('only the selected feed tab opens filters and switching tabs keeps the search and filter', async ({page, isMobile}) => {
  await mockAPI(page, {savedReads: true});
  if (isMobile) await page.setViewportSize({width: 320, height: 640});
  await page.goto('/');
  const activate = (locator: Locator) => isMobile ? locator.tap() : locator.click();
  const postsTab = page.getByRole('tab', {name: 'Posts', exact: true});
  const mediaTab = page.getByRole('tab', {name: 'Media', exact: true});
  const menu = page.getByRole('menu', {name: 'Feed filters'});
  const search = page.getByRole('searchbox', {name: 'Search reviewed archive'});
  await expect(postsTab).toHaveAttribute('aria-haspopup', 'menu');
  await expect(postsTab).toContainText('With claims');
  await expect(mediaTab).not.toHaveAttribute('aria-haspopup', 'menu');
  await expect(menu).toBeHidden();
  await search.fill('visual');
  await activate(mediaTab);
  await expect(mediaTab).toHaveAttribute('aria-expanded', 'false');
  await expect(postsTab).not.toHaveAttribute('aria-haspopup', 'menu');
  await activate(mediaTab);
  await expect(mediaTab).toHaveAttribute('aria-expanded', 'true');
  await expect(menu.getByRole('menuitemradio')).toHaveText(['With claims', 'All reviewed', 'High harm']);
  await expect(menu.getByRole('menuitemradio', {checked: true})).toHaveText('With claims');
  await expect(menu).toBeInViewport({ratio: 1});
  await activate(menu.getByRole('menuitemradio', {name: 'All reviewed'}));
  await expect(menu).toBeHidden();
  await expect(mediaTab).toContainText('All reviewed');
  await expect(page).toHaveURL(/#home\?filter=reviewed&q=visual&type=media$/);
  await expect(page.locator('#post-500')).toBeVisible();

  await mediaTab.press('Space');
  await expect(menu.getByRole('menuitemradio', {name: 'All reviewed', checked: true})).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(mediaTab).toBeFocused();
  await mediaTab.press('Enter');
  await expect(menu).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(menu).toBeHidden();
  await activate(mediaTab);
  await expect(menu).toBeVisible();
  await activate(page.getByRole('heading', {level: 1}));
  await expect(menu).toBeHidden();
  await activate(postsTab);
  await expect(postsTab).toContainText('All reviewed');
  await expect(search).toHaveValue('visual');
  await expect(page).toHaveURL(/#home\?filter=reviewed&q=visual$/);
});

test('context-only support stays in All reviewed and its saved evidence remains accessible', async ({page}) => {
  const saved = review(posts[0].content_text);
  saved.has_post_claim = true;
  saved.fact_check!.context_claim_indices = [0];
  saved.fact_check!.verdict = 'no_verifiable_claim';
  saved.fact_check!.fact_check_status = 'no_verifiable_claim';
  const archived = {...posts[0], id: '701'};
  const row = {item: archived, review: saved};
  await mockAPI(page, {savedReads: true, savedReviews: {'501': saved}});
  await page.route('**/api/editorial/feed?*', route => route.fulfill({json: {items: [row], next_cursor: null}}));
  await page.route('**/api/editorial/posts/701', route => route.fulfill({json: row}));
  await page.goto('/');
  await expect(page.locator('#post-500')).toBeVisible();
  await expect(page.locator('#post-501, #post-701')).toHaveCount(0);
  await selectFeedFilter(page, 'All reviewed');
  await expect(page.locator('#post-501 .card-fact-trigger')).toHaveText('No substantive claim');
  await expect(page.locator('#post-701 .card-fact-trigger')).toHaveText('No substantive claim');
  await page.goto('/#post-701?review=overview&claim=1');
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('.article-verdict')).toHaveText('No substantive claim');
  await expect(dialog.locator('.review-appendix')).toHaveAttribute('open');
  await expect(dialog.locator('[data-context-claim="0"]')).toContainText(saved.fact_check!.claims[0].explanation);
  await expect(dialog.getByRole('region', {name: 'Sources'}).getByRole('link')).toBeVisible();
});

test('default Claims keeps assessed zeros and an explicit search also finds unscored claims', async ({page}) => {
  const unscored = review(posts[0].content_text);
  unscored.has_scored_evidence = false;
  unscored.has_post_claim = true;
  const zero = review(posts[1].content_text, 1);
  zero.has_scored_evidence = true;
  zero.has_post_claim = true;
  Object.assign(zero.harm!, {score: 0, level: 'none'});
  Object.assign(zero.fact_check!.content_harm, {score: 0, level: 'none', findings: []});
  await mockAPI(page, {savedReads: true, savedReviews: {'501': unscored, '500': zero}});
  const requests: URLSearchParams[] = [];
  await page.route('**/api/editorial/feed?*', route => {
    requests.push(new URL(route.request().url()).searchParams);
    return route.fulfill({json: {items: [], next_cursor: null}});
  });
  await page.goto('/');
  await expect(page.locator('#post-500').getByTestId('harm-meter')).toContainText('0/100');
  const dialog = page.getByRole('dialog');
  const article = dialog.getByTestId('actual-truth');
  await page.locator('#post-500').getByRole('button', {name: 'Review & sources'}).click();
  await expect(article).toContainText(/\b0\s*\/\s*100\b/, {useInnerText: true});
  await expect(dialog.locator('.review-appendix')).not.toHaveAttribute('open');
  await dialog.getByRole('button', {name: 'Close review'}).click();
  await expect(page.locator('#post-501')).toHaveCount(0);
  expect(requests.some(params => params.get('filter') === 'claims' && params.get('scored') === 'true')).toBe(true);
  await page.getByRole('searchbox', {name: 'Search reviewed archive'}).fill('Apollo 11');
  await expect(page.locator('#post-501')).toBeVisible();
  await expect.poll(() => requests.some(params => params.get('q') === 'Apollo 11' && !params.has('scored'))).toBe(true);
  await expect(page.locator('#post-501').getByTestId('harm-meter')).toHaveText('Assessment limits');
  await page.locator('#post-501').getByRole('button', {name: 'Review & sources'}).click();
  await expect(article).toContainText('Assessment limits', {useInnerText: true});
  await expect(article).not.toContainText(/\d+\s*\/\s*100\b/, {useInnerText: true});
});

test('archive search finds an older image by its transcript and retains the active filters', async ({page}) => {
  await mockAPI(page, {savedReads: true});
  const item = {...posts[1], id: '417', content_text: 'A scanned record.'};
  const saved = review(item.content_text, 1);
  saved.fact_check!.screenshot_transcripts = [{image_index: 0, speaker: null, text: 'Older budget decision', uncertain: false}];
  const requests: URLSearchParams[] = [];
  await page.route('**/api/editorial/feed?*', route => {
    const params = new URL(route.request().url()).searchParams;
    requests.push(params);
    const match = params.get('q') === 'Older budget decision' && params.get('media') === 'true' && params.get('filter') === 'reviewed';
    return route.fulfill({json: {items: match ? [{item, review: saved}] : [], next_cursor: null}});
  });
  await page.goto('/');
  await selectFeedFilter(page, 'All reviewed');
  await page.getByRole('tab', {name: 'Media'}).click();
  const search = page.getByRole('searchbox', {name: 'Search reviewed archive'});
  await search.fill('Older budget decision');
  const found = page.locator('#post-417');
  await expect(found).toBeVisible();
  await expect(page.getByTestId('post-card')).toHaveCount(1);
  await expect(page.getByRole('button', {name: 'Load more posts'})).toHaveCount(0);
  expect(requests.filter(params => params.get('q') === 'Older budget decision').every(params => !params.has('max_id'))).toBeTruthy();
  const url = page.url();
  await found.getByRole('button', {name: 'Review & sources'}).click();
  await expect(page).toHaveURL(/#post-417\?review=overview$/);
  await page.goBack();
  await expect(page).toHaveURL(url);
  await expect(found.getByRole('button', {name: 'Review & sources'})).toBeFocused();
  await page.reload();
  await expect(search).toHaveValue('Older budget decision');
  await expect(page.getByRole('tab', {name: 'Media'})).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('tab', {selected: true})).toHaveAccessibleDescription('Filter: All reviewed');
  await expect(found).toBeVisible();
});

test('retrying the next archive page keeps earlier cards and focuses the first new post', async ({page}) => {
  await mockAPI(page);
  const rows = posts.map(item => ({item, review: review(item.content_text, item.media_attachments.length)}));
  const cursors: string[] = [];
  await page.route('**/api/feed?*', route => route.fulfill({json: {posts: [], next_cursor: null}}));
  await page.route('**/api/editorial/feed?*', route => {
    const cursor = new URL(route.request().url()).searchParams.get('max_id');
    if (!cursor) return route.fulfill({json: {items: [rows[0]], next_cursor: '501'}});
    cursors.push(cursor);
    if (cursors.length === 1) return route.fulfill({status: 503, json: {}});
    return route.fulfill({json: {items: rows.slice(1), next_cursor: null}});
  });
  await page.goto('/#home?filter=reviewed');
  await page.getByRole('button', {name: 'Load more posts'}).click();
  const retry = page.getByRole('button', {name: 'Retry', exact: true});
  await expect(retry).toBeVisible();
  await expect(page.locator('#post-501')).toBeVisible();
  await retry.click();
  await expect(page.locator('#post-500')).toBeFocused();
  await expect(page.getByTestId('post-card')).toHaveCount(3);
  await expect(retry).toBeHidden();
  expect(cursors).toEqual(['501', '501']);
});

test('a direct review link recovers after retry and Escape returns to its archived post', async ({page}) => {
  await mockAPI(page);
  const record = {item: posts[0], review: review(posts[0].content_text)};
  await page.route('**/api/editorial/posts/501', route => route.fulfill({json: record}));
  await page.route('**/api/editorial/posts/501', route => route.fulfill({status: 503, json: {}}), {times: 1});
  await page.goto('/#post-501?review=overview');
  await page.getByRole('button', {name: 'Retry', exact: true}).click();
  const dialog = page.getByRole('dialog', {name: 'Review & sources'});
  await expect(dialog).toBeVisible();
  await expect(page).toHaveTitle(/Review/);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(page).toHaveTitle(/Archived post/);
  const post = page.locator('#post-501');
  await expect(post).toBeFocused();
  await expect(post.getByRole('button', {name: 'Review & sources'})).toContainText(/\bReview\b/, {useInnerText: true});
});

test('two Back steps close a review then restore the precise card, scroll and loaded page', async ({page}) => {
  await mockAPI(page);
  const rows = Array.from({length: 12}, (_, index) => {
    const item = {...posts[0], id: String(419 - index), content_text: 'Archive entry ' + index + '. ' + posts[0].content_text.repeat(2)};
    return {item, review: review(item.content_text)};
  });
  await page.route('**/api/feed?*', route => route.fulfill({json: {posts: [], next_cursor: null}}));
  await page.route('**/api/editorial/feed?*', route => {
    const older = new URL(route.request().url()).searchParams.has('max_id');
    return route.fulfill({json: {items: older ? rows.slice(8) : rows.slice(0, 8), next_cursor: older ? null : rows[7].item.id}});
  });
  const row = rows[9];
  await page.route('**/api/editorial/posts/' + row.item.id, route => route.fulfill({json: row}));
  await page.goto('/#home?filter=reviewed');
  await page.getByRole('button', {name: 'Load more posts'}).click();
  const target = page.locator('#post-' + row.item.id).getByRole('link', {name: /Open post from/});
  await target.scrollIntoViewIfNeeded();
  await target.focus();
  const y = await page.evaluate(() => scrollY);
  expect(y).toBeGreaterThan(1000);
  await target.click();
  const open = page.getByRole('button', {name: 'Review & sources'});
  await open.click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(open).toBeFocused();
  await expect(page).toHaveURL(new RegExp('#post-' + row.item.id + '$'));
  await page.goBack();
  await expect(target).toBeFocused();
  await expect.poll(async () => Math.abs(await page.evaluate(() => scrollY) - y)).toBeLessThan(3);
  await expect(page.getByTestId('post-card')).toHaveCount(12);
  await page.reload();
  await expect(page.getByTestId('post-card')).toHaveCount(12);
});

test('bookmarks open independently of Home media and recover saved text and review through an outage', async ({page}) => {
  const stats = await mockAPI(page, {savedReads: true});
  let unavailable = true;
  await page.route('**/api/editorial/posts/501', route => unavailable ?
    route.fulfill({status: 503, json: {}}) : route.fulfill({json: {item: posts[0], review: review(posts[0].content_text)}}));
  await page.goto('/#saved');
  await expect(page.getByText('No bookmarks on this device', {exact: true})).toBeVisible();
  await expect(page.getByRole('searchbox')).toHaveCount(0);
  await expect(page.getByRole('tablist')).toHaveCount(0);
  await page.getByRole('link', {name: 'Browse posts'}).click();
  await page.locator('#post-501').getByRole('button', {name: 'Bookmark post'}).click();
  await page.getByRole('tab', {name: 'Media'}).click();
  await page.getByRole('link', {name: 'Bookmarks', exact: true}).click();
  await expect(page.getByRole('tab', {name: 'Posts'})).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('tab', {selected: true})).not.toHaveAttribute('aria-haspopup', 'menu');
  await page.reload();
  const card = page.locator('#post-501');
  await expect(card).toContainText(posts[0].content_text);
  await expect(card.getByText(/Saved review · checked .*2026/)).toBeVisible();
  await expect(card.getByTestId('harm-meter')).toBeVisible();
  await card.getByRole('button', {name: 'Review & sources'}).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByRole('button', {name: 'Close review'}).click();
  unavailable = false;
  await card.getByRole('button', {name: 'Retry'}).click();
  await expect(card.getByText(/Saved review · checked/)).toHaveCount(0);
  expect(stats.freshCalls).toBe(0);
  await page.getByRole('link', {name: 'Home', exact: true}).click();
  await expect(page.getByRole('tab', {name: 'Media'})).toHaveAttribute('aria-selected', 'true');
});

test('a bookmarked review picks up the context decision even before a new grading timestamp is saved', async ({page}) => {
  const item = {...posts[0], id: '720', content_text: 'The family arrived today.'};
  const saved = review(item.content_text);
  saved.harm_composition!.graded_at = '2026-12-01T00:00:00Z';
  const current = structuredClone(saved);
  current.harm_composition!.graded_at = null;
  current.fact_check!.context_claim_indices = [0];
  await mockAPI(page);
  await page.route('**/api/editorial/posts/720', route => route.fulfill({json: {item, review: current}}));
  await page.addInitScript(row => localStorage.setItem('truth-reader-bookmarks', JSON.stringify({'720': row})), {item, review: saved});
  await page.goto('/#saved');
  await expect(page.locator('#post-720 .card-fact-trigger')).toHaveText('No substantive claim');
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('truth-reader-bookmarks')!)['720'].review.fact_check.context_claim_indices)).toEqual([0]);
});

test('a bookmark refreshes its scripture judgement independently of the saved harm grade', async ({page}) => {
  const item = {...posts[0], id: '721', content_text: 'Protect the residents. The mayor is responsible for any and all harm.'};
  const saved = review(item.content_text);
  saved.harm_composition!.graded_at = '2026-12-01T00:00:00Z';
  saved.christlike = {verdict: 'aligns', rubric_version: 'christian-alignment-v7', signals: [
    {trait: 'care_for_vulnerable', behavior: 'Protecting others', direction: 'supports', source: 'text',
      excerpt: 'Protect the residents.', application: 'The writer calls for residents’ safety.',
      scripture: {reference: 'Philippians 2:4', teaching: 'Look to others’ interests.', url: 'https://ebible.org/eng-web/PHP02.htm#V4'}},
  ]};
  const current = structuredClone(saved);
  current.harm_composition!.graded_at = null;
  current.christlike = {verdict: 'mixed', rubric_version: 'christian-alignment-v8', signals: [
    ...saved.christlike.signals,
    {trait: 'truthful_speech', behavior: 'Assigning blame', direction: 'clashes', source: 'text', primary: true,
      excerpt: 'The mayor is responsible for any and all harm.', application: 'The writer assigns blame in advance.',
      scripture: {reference: 'John 7:24', teaching: 'Judge fairly.', url: 'https://ebible.org/eng-web/JHN07.htm#V24'}},
  ]};
  const stats = await mockAPI(page);
  await page.route('**/api/editorial/posts/721', route => route.fulfill({json: {item, review: current}}));
  await page.addInitScript(row => {
    if (!localStorage.getItem('truth-reader-bookmarks')) localStorage.setItem('truth-reader-bookmarks', JSON.stringify({'721': row}));
  }, {item, review: saved});
  await page.goto('/#saved');
  const card = page.locator('#post-721');
  await expect(card.locator('.bible-judgement')).toHaveText('MIXED');
  await expect(card.getByTestId('ranked-teaching')).toContainText('John 7:24');
  const bookmark = () => page.evaluate(() => JSON.parse(localStorage.getItem('truth-reader-bookmarks')!)['721']);
  const updated = {...saved, christlike: current.christlike};
  await expect.poll(bookmark).toEqual({item, review: updated});

  // A stale archive replica can still supply fresh engagement counts.
  const latestItem = {...item, replies_count: 1700};
  const stale = {...current, christlike: saved.christlike};
  await page.route('**/api/editorial/posts/721', route => route.fulfill({json: {item: latestItem, review: stale}}));
  await page.reload();
  await expect.poll(bookmark).toEqual({item: latestItem, review: updated});
  await expect(card.locator('.bible-judgement')).toHaveText('MIXED');
  expect(stats.freshCalls).toBe(0);
});

test('a saved maximum is replaced by the current grade for the same evidence', async ({page}) => {
  const current = review(posts[0].content_text);
  current.harm_composition!.policy_version = 'impact-v6';
  current.harm_composition!.graded_at = null;
  const previous = structuredClone(current);
  previous.harm!.score = 100;
  Object.assign(previous.harm_composition!, {policy_version: 'impact-v5', graded_at: '2026-12-01T00:00:00Z', combined_score: 100});
  const stats = await mockAPI(page);
  await page.route('**/api/editorial/posts/501', route => route.fulfill({json: {item: posts[0], review: current}}));
  await page.addInitScript(row => localStorage.setItem('truth-reader-bookmarks', JSON.stringify({'501': row})),
    {item: posts[0], review: previous});
  await page.goto('/#saved');
  await expect(page.locator('#post-501').getByTestId('harm-meter')).toContainText('12/100');
  expect(stats.freshCalls).toBe(0);
});

test('a copied comment link opens only the exact archived reply on a fresh visit', async ({page}) => {
  const stats = await mockAPI(page);
  const item = fixtureComment(4);
  item.account.display_name = '@READER5';
  const saved = review(item.content_text);
  const route = '/api/editorial/posts/501/comments/' + item.id;
  const requests: string[] = [];
  page.on('request', request => { if (request.url().includes('/api/')) requests.push(request.method() + ' ' + new URL(request.url()).pathname); });
  await page.route('**' + route, request => request.fulfill({json: {item, review: saved, parent: posts[0]}}));
  await page.goto('/#post-501/comment-' + item.id + '?review=harm');
  const dialog = page.getByRole('dialog', {name: 'Review & sources', exact: true});
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveAccessibleDescription(/Reply by @reader5/);
  await expect(dialog.getByRole('button', {name: 'Close review'})).toBeFocused();
  await expect(dialog.getByTestId('actual-truth')).toBeInViewport();
  await expect(dialog.locator('.dialog-body')).toHaveJSProperty('scrollTop', 0);
  await expect(dialog.locator('.review-appendix')).not.toHaveAttribute('open');
  await dialog.getByRole('button', {name: 'Close review'}).click();
  const card = page.getByTestId('comment');
  await expect(card).toContainText(item.content_text);
  await expect(card.locator('.avatar')).toHaveText('R');
  await expect(card.getByRole('heading', {name: '@reader5', exact: true}).getByRole('link')).toHaveAttribute('href', '#commenter/acct:reader5');
  await expect(card.getByText('@reader5', {exact: true})).toHaveCount(1);
  await expect(card.getByRole('button', {name: 'Share as image'})).toBeVisible();
  const more = card.getByRole('button', {name: 'More actions'});
  const original = card.getByRole('link', {name: 'Original reply on Truth Social'});
  await expect(original).toBeHidden();
  await more.press('Enter');
  await expect(more).toHaveAttribute('aria-expanded', 'true');
  await expect(original).toHaveAttribute('href', 'https://truthsocial.com/@reader5/posts/' + item.id);
  const canonicalURL = new URL(page.url()).origin + '/#post-501/comment-' + item.id + '?review=overview';
  await page.evaluate(() => {
    let copied = '';
    Object.defineProperty(navigator, 'clipboard', {configurable: true, value: {
      readText: async () => copied,
      writeText: async (value: string) => {
        if (copied) throw new DOMException('Fixture denies the second copy', 'NotAllowedError');
        copied = value;
      },
    }});
  });
  const copy = card.getByRole('button', {name: 'Copy review link'});
  await copy.click();
  await expect(card.getByText('Link copied', {exact: true})).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(canonicalURL);
  await copy.click();
  const manualLink = card.getByRole('textbox', {name: 'Review link'});
  await expect(manualLink).toBeFocused();
  await expect(manualLink).toHaveValue(canonicalURL);
  expect(await manualLink.evaluate((input: HTMLInputElement) =>
    input.selectionStart === 0 && input.selectionEnd === input.value.length)).toBe(true);
  await manualLink.press('Escape');
  await expect(more).toBeFocused();
  await expect(original).toBeHidden();
  await expect(card.locator('.community-rating')).toHaveCount(0);
  expect(new Set(requests)).toEqual(new Set(['GET ' + route]));
  expect(stats.ratingLookups).toHaveLength(0);
  expect(stats.ratingSubmissions).toHaveLength(0);
  expect(stats.reviews).toHaveLength(0);
});

test('blocked bookmark storage alerts on an archived post only after saving or removing a bookmark', async ({page}) => {
  await mockAPI(page);
  const record = {item: posts[0], review: review(posts[0].content_text)};
  await page.route('**/api/editorial/posts/501', route => route.fulfill({json: record}));
  await page.addInitScript(() => {
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key, value) {
      if (key === 'truth-reader-bookmarks') throw new DOMException('Storage denied', 'SecurityError');
      set.call(this, key, value);
    };
  });
  await page.goto('/#post-501');
  const save = page.getByRole('button', {name: 'Bookmark post'});
  const alert = page.getByRole('alert');
  await expect(save).toBeVisible();
  await expect(alert).toHaveCount(0);
  await save.click();
  await expect(alert).toContainText(/bookmark/i);
  await page.getByRole('button', {name: 'Remove bookmark'}).click();
  await expect(save).toBeVisible();
  await expect(alert).toContainText(/bookmark/i);
});

test('a full browser store keeps both original posts and the newest review snapshot', async ({page}) => {
  await mockAPI(page, {savedReads: true});
  await page.addInitScript(() => {
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key, value) {
      if (key === 'truth-reader-bookmarks' && Object.values(JSON.parse(value) as Record<string, {review?: unknown}>).filter(row => row.review).length > 1)
        throw new DOMException('Fixture full', 'QuotaExceededError');
      set.call(this, key, value);
    };
  });
  await page.goto('/');
  for (const id of ['501', '500']) await page.locator('#post-' + id).getByRole('button', {name: 'Bookmark post'}).click();
  await expect.poll(() => page.evaluate(() => {
    const saved = JSON.parse(localStorage.getItem('truth-reader-bookmarks') || '{}');
    return [saved['501']?.item?.id, !!saved['501']?.review, saved['500']?.item?.id, !!saved['500']?.review];
  })).toEqual(['501', false, '500', true]);
  await page.goto('/#saved');
  await page.reload();
  await expect(page.getByTestId('post-card')).toHaveCount(2);
  await expect(page.locator('#post-500').getByTestId('harm-meter')).toBeVisible();
});

test('legacy game links preserve feed order and editorial scores with community ratings hidden', async ({page}) => {
  const limited = review(posts[0].content_text);
  limited.highlight_recheck_required = true;
  const stats = await mockAPI(page, {savedReads: true, savedReviews: {'501': limited}});
  await page.goto('/#home?game=1');
  await expect(page.getByText('2 reviewed posts')).toBeVisible();
  await expect(page.getByTestId('post-card').first()).toHaveAttribute('id', 'post-501');
  await expect(page.getByRole('slider')).toHaveCount(0);
  await expect(page.getByRole('button', {name: 'Guess the Score'})).toHaveCount(0);
  await expect(page.getByRole('group', {name: 'Community harm rating'})).toHaveCount(0);
  await expect(page.getByTestId('harm-meter')).toHaveCount(2);
  await selectFeedFilter(page, 'All reviewed');
  await expect(page).toHaveURL(/#home\?filter=reviewed$/);
  expect(stats.ratingLookups).toHaveLength(0);
  expect(stats.ratingSubmissions).toHaveLength(0);
});

test('a long archive reads community totals only for nearby cards and batches those reads', async ({page}) => {
  await enableReaderFeatures(page, {showCommunityRatings: true});
  const stats = await mockAPI(page, {savedReads: true});
  const rows = Array.from({length: 20}, (_, i) => {
    const item = {...posts[0], id: String(910 - i), content_text: 'Archive report ' + i + '. ' + posts[0].content_text};
    return {item, review: review(item.content_text)};
  });
  await page.route('**/api/feed?*', route => route.fulfill({json: {posts: [], next_cursor: null}}));
  await page.route('**/api/editorial/feed?*', route => route.fulfill({json: {items: rows, next_cursor: null}}));
  await page.setViewportSize({width: 760, height: 900});
  await page.goto('/');
  await expect(page.getByTestId('post-card')).toHaveCount(20);
  await expect(page.getByTestId('post-card').first().getByRole('group', {name: 'Community harm rating'})).toHaveAccessibleDescription('No ratings yet');
  expect(stats.ratingLookups.some(ids => ids.length > 1)).toBe(true);
  expect(stats.ratingLookups.flat().length).toBeLessThan(20);
  expect(stats.ratingLookups.flat()).not.toContain(rows[19].item.id);
  const last = page.getByTestId('post-card').last().getByRole('group', {name: 'Community harm rating'});
  await last.scrollIntoViewIfNeeded();
  await expect(last).toHaveAccessibleDescription('No ratings yet');
  expect(stats.ratingLookups.flat().filter(id => id === rows[19].item.id)).toHaveLength(1);
  expect(stats.ratingSubmissions).toHaveLength(0);
});
