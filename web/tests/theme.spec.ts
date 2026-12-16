import {expect, test, type Locator} from '@playwright/test';
import {expectCardRatings} from './cardAssertions';
import {fixtureComment, mockAPI, posts, review} from './fixtures';
import type {Rankings} from '../src/types';

const surfaces = {light: [255, 255, 255], dark: [8, 5, 27]};

// Composite through transparent rows and navigation, including CSS Color 4 values.
async function colors(locator: Locator, property = 'color') {
  return locator.evaluate((element, property) => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const context = canvas.getContext('2d', {willReadFrequently: true})!;
    function paint(color: string) {
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
    }
    const pixel = () => Array.from(context.getImageData(0, 0, 1, 1).data).slice(0, 3);
    const ancestors: Element[] = [];
    for (let node: Element | null = element; node; node = node.parentElement) ancestors.push(node);
    paint('white');
    for (const node of ancestors.reverse()) paint(getComputedStyle(node).backgroundColor);
    const background = pixel();
    paint(getComputedStyle(element).getPropertyValue(property));
    return {background, foreground: pixel()};
  }, property);
}

function luminance(rgb: number[]) {
  const [r, g, b] = rgb.map(byte => {
    const channel = byte / 255;
    return channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4;
  });
  return .2126 * r + .7152 * g + .0722 * b;
}

function contrast(first: number[], second: number[]) {
  const [a, b] = [luminance(first), luminance(second)].sort((x, y) => y - x);
  return (a + .05) / (b + .05);
}

async function expectContrast(locator: Locator, minimum = 4.5, property = 'color') {
  const {background, foreground} = await colors(locator, property);
  expect(contrast(background, foreground), `${locator} ${property} against its background`).toBeGreaterThanOrEqual(minimum);
}

async function expectDividedRows(rows: Locator) {
  const [bottom, top] = await rows.evaluateAll(([first, second]) => [
    parseFloat(getComputedStyle(first).borderBottomWidth), parseFloat(getComputedStyle(second).borderTopWidth),
  ]);
  expect(bottom + top, `divider between ${rows} rows`).toBe(1);
  const divider = bottom ? await colors(rows.first(), 'border-bottom-color') : await colors(rows.nth(1), 'border-top-color');
  expect(divider.foreground, `visible divider between ${rows} rows`).not.toEqual(divider.background);
}

async function expectFlatCard(card: Locator) {
  await expect(card).toHaveCSS('border-radius', '0px');
  const notes = card.locator('.rank-comment-review');
  await expect(notes).toHaveCSS('border-top-width', '1px');
  const divider = await colors(notes, 'border-top-color');
  expect(divider.foreground, 'visible divider above the review notes').not.toEqual(divider.background);

  const action = notes.locator('.card-review-action');
  const label = action.locator(':scope > span');
  await expect(label).toHaveText('Review & sources');
  await expect(action).toHaveCSS('text-decoration-line', 'none');
  await expect(label).toHaveCSS('text-decoration-line', 'none');
  const hitArea = (await action.boundingBox())!;
  expect(Math.min(hitArea.width, hitArea.height), 'review tap target').toBeGreaterThanOrEqual(44);
  expect((await label.boundingBox())!.height, 'compact label inside the larger tap target').toBeLessThan(hitArea.height);
  const selected = await colors(action, '--selected');
  expect((await colors(label)).background, 'theme fill on the review action').toEqual(selected.foreground);
  await expectContrast(label);
  for (const caption of await card.locator('.score-caption').all()) await expectContrast(caption);
}

test('narrow feeds keep reading and sharing actions on one line as labels collapse', async ({page}) => {
  await mockAPI(page, {verdict: 'disputed'});
  await page.setViewportSize({width: 320, height: 740});
  await page.goto('/');
  const footer = page.getByTestId('post-card').first().locator('.rank-card-footer');
  await expect(footer.locator('.card-review-action')).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const buttons = footer.getByRole('button');
  await expect(buttons).toHaveCount(5);
  for (const width of [320, 370, 390, 466]) {
    await page.setViewportSize({width, height: 740});
    const positions = await buttons.evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().top));
    expect(Math.max(...positions) - Math.min(...positions)).toBeLessThan(1);
    expect((await footer.boundingBox())!.height).toBe(44);
  }
});

test('the OS theme reaches the feed, open replies and review controls without a reload', async ({page}) => {
  const saved = review(posts[0].content_text, 0, 'disputed');
  await mockAPI(page, {savedReads: true, partial: true, savedReviews: {'501': saved}});
  await page.emulateMedia({colorScheme: 'light'});
  await page.goto('/');
  const postsInFeed = page.getByTestId('post-card');
  const post = postsInFeed.first().locator('.post-body');
  await post.getByRole('button', {name: 'Show first 100 comments'}).click();
  const thread = page.getByRole('region', {name: 'Comments', exact: true});
  const replies = thread.getByTestId('comment');
  await expect(replies).toHaveCount(2);
  const reply = replies.first();
  const nav = page.getByRole('navigation', {name: /^(Main|Mobile) navigation$/});
  const search = page.getByRole('searchbox', {name: 'Search reviewed archive'});
  const mark = post.getByTestId('passage-highlight').first().getByRole('button');
  const score = post.getByTestId('harm-meter');
  const opener = post.getByRole('button', {name: 'Review & sources'});

  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({colorScheme: scheme});
    for (const surface of [page.locator('body'), page.getByRole('main'), page.locator('.feed-header'), nav,
      postsInFeed.first(), post, thread, reply]) {
      expect((await colors(surface)).background, `${scheme} ${surface}`).toEqual(surfaces[scheme]);
    }
    await expectDividedRows(postsInFeed);
    await expectDividedRows(replies);
    await expectFlatCard(post);
    await expectFlatCard(reply);
    await expect(post.getByTestId('card-original')).toHaveText(posts[0].content_text);
    await expect(reply.getByTestId('card-original')).toHaveText(fixtureComment(0).content_text);
    await expect(score).toHaveText(/42\/100\s*Moderate harm/);
    await expectCardRatings(post, '42/100', 'Disputed', '30/60');
    await expectCardRatings(reply, '12/100', 'Unverifiable opinion');
    await expect(post.locator('.fact-badge')).toHaveCount(0);
    for (const text of [post.locator('.original-text'), reply.locator('.original-text'), post.locator('time'),
      score.locator('.rank-score-value'), post.locator('.rank-factuality-risk'), reply.getByTestId('harm-meter'), reply.locator('.fact-badge'), search]) {
      await expectContrast(text);
    }
    await expect(mark).toHaveCSS('text-decoration-line', 'underline');
    await expect(mark).toHaveCSS('font-weight', '500');
    const passage = post.getByTestId('passage-pill').first();
    await mark.focus();
    expect((await colors(mark)).background, 'focused passage tint').not.toEqual(surfaces[scheme]);
    await expectContrast(mark);
    await expectContrast(mark, 3, 'text-decoration-color');
    await expectContrast(passage, 3, 'border-inline-start-color');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    await opener.press('Enter');
    const dialog = page.getByRole('dialog', {name: 'Review & sources'});
    await expect(dialog).toBeVisible();
    const dialogLuminance = luminance((await colors(dialog)).background);
    if (scheme === 'dark') expect(dialogLuminance).toBeLessThan(.18);
    else expect(dialogLuminance).toBeGreaterThan(.75);
    await expectContrast(dialog.getByRole('heading', {name: 'Review & sources'}));
    await expectContrast(dialog.locator('#review-facts .claim p').first());
    await expectContrast(dialog.getByRole('region', {name: 'Sources'}).getByRole('link').first());
    await dialog.getByText('Review details', {exact: true}).click();
    const harm = dialog.getByRole('region', {name: 'Detailed harm score'});
    await expectContrast(harm.locator('.detail-score'));
    await expectContrast(dialog.getByRole('button', {name: 'Close review'}), 3);
    const lit = harm.locator('.meter .lit');
    await expect(lit).toHaveCount(9);
    const fill = (await colors(lit.first())).background;
    const track = (await colors(harm.locator('.meter i:not(.lit)').first())).background;
    expect(contrast(fill, track), 'filled and empty harm meter segments').toBeGreaterThanOrEqual(3);
    await page.keyboard.press('Escape');
    await expect(opener).toBeFocused();
  }
});

test('Hall of Claims rows use the same surface and keep the factuality ratings distinct', async ({page}) => {
  await mockAPI(page);
  const linked = {...posts[0], content_text: 'See https://example.org/report for the original record.'};
  const entries = [linked, posts[1]].map((item, index) => ({
    item, rank: index + 1, parent: null, review: review(item.content_text, item.media_attachments.length, index ? 'mixed' : 'disputed'),
    factuality_points: index ? 20 : 30, disputed_claims: index ? 0 : 1, mixed_claims: index ? 1 : 0,
    unverified_claims: 0, harmful_comments: 0, avatar_available: false,
  }));
  const rankings: Rankings = {
    untruthful_posts: entries, harmful_posts: [], commenters: [], scope: 'Saved reviews.', generated_at: posts[0].created_at,
    coverage: {posts_observed: 2, posts_reviewed: 2, comments_observed: 0, comments_reviewed: 0, excluded_reviews: 0,
      harmful_commenters: 0, oldest_post: posts[1].created_at, newest_post: posts[0].created_at},
    methodology: {untruthful: 'Sourced fact checks.', harmful: '', commenters: ''},
  };
  await page.route('**/api/rankings', route => route.fulfill({json: rankings}));
  await page.emulateMedia({colorScheme: 'dark'});
  await page.goto('/#hall-of-claims');
  const cards = page.getByTestId('ranked-card');
  await expect(cards).toHaveCount(2);
  const ratings = cards.locator('.rank-factuality-risk');
  for (const scheme of ['dark', 'light'] as const) {
    await page.emulateMedia({colorScheme: scheme});
    await expectCardRatings(cards.first(), '42/100', 'Disputed', '30/60');
    await expectCardRatings(cards.last(), '32/100', 'Sorta true', '20/60');
    await expect(cards.locator('.fact-badge')).toHaveCount(0);
    await expectDividedRows(cards);
    for (const card of await cards.all()) {
      await expectFlatCard(card);
      expect((await colors(card)).background, `${scheme} Hall row`).toEqual(surfaces[scheme]);
      await expectContrast(card.locator('.rank-factuality-risk'));
      await expectContrast(card.locator('.rank-score-value'));
    }
    expect((await colors(ratings.first())).foreground).not.toEqual((await colors(ratings.last())).foreground);
    const link = cards.first().locator('.highlighted-link');
    await link.focus();
    await expectContrast(link);
    await expectContrast(cards.first().locator('.passage-link-control'));
  }
});
