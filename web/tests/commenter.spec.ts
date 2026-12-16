import { expect, test } from '@playwright/test';
import { fixtureComment, mockAPI, posts, review } from './fixtures';

function reply(index: number, parent = posts[0]) {
  const item = {...fixtureComment(index), account: fixtureComment(0).account};
  return {item, parent, review: review(item.content_text)};
}

test('a thread can open a handle-only profile and restore expanded replies on Back', async ({page}) => {
  const stats = await mockAPI(page, {savedReads: true});
  const item = fixtureComment(11);
  await page.route('**/api/editorial/commenters/*', route => {
    expect(decodeURIComponent(new URL(route.request().url()).pathname)).toBe('/api/editorial/commenters/acct:reader12');
    return route.fulfill({json: {account: item.account, total: 1, items: [{item, parent: posts[0], review: review(item.content_text)}], next_cursor: null}});
  });
  await page.goto('/');
  const post = page.locator('#post-501');
  await expect(post.getByRole('link', {name: '@realDonaldTrump'})).toHaveAttribute('href', 'https://truthsocial.com/@realDonaldTrump');
  await post.getByRole('button', {name: 'Show first 100 comments'}).click();
  await post.getByRole('button', {name: /Show 20 more comments/}).click();
  const name = post.locator('#comment-' + item.id).getByRole('link', {name: 'Reader 12', exact: true});
  await name.focus();
  const before = await page.evaluate(() => scrollY);
  const calls = stats.batchCalls;
  await name.press('Enter');
  await expect(page.getByRole('heading', {name: 'Commenter profile'})).toBeVisible();
  await expect(page.getByTestId('comment')).toHaveCount(1);
  await page.goBack();
  await expect(name).toBeFocused();
  await expect.poll(async () => Math.abs(await page.evaluate(() => scrollY) - before)).toBeLessThan(3);
  expect(stats.commentCalls).toBe(1);
  expect(stats.batchCalls).toBe(calls);
});

test('a profile paginates saved replies, retries in place and opens the right review and parent', async ({page}) => {
  const stats = await mockAPI(page);
  const first = reply(1);
  const second = reply(0, posts[1]);
  let fail = true;
  await page.route('**/api/editorial/commenters/*', route => {
    const path = new URL(route.request().url());
    expect(path.searchParams.get('limit')).toBe('20');
    const next = path.searchParams.get('cursor');
    if (next && fail) {
      fail = false;
      return route.fulfill({status: 503});
    }
    return route.fulfill({json: {account: first.item.account, total: 2, items: next ? [second] : [first], next_cursor: next ? null : first.item.id}});
  });
  await page.route('**/api/editorial/posts/500', route => route.fulfill({json: {item: second.parent, review: review(second.parent.content_text, 1)}}));
  await page.goto('/#commenter/acct:reader1');
  await expect(page.getByText('2 flagged replies')).toBeVisible();
  await page.getByRole('button', {name: 'Load more replies'}).click();
  await expect(page.getByRole('alert')).toContainText('Replies couldn’t be loaded');
  await expect(page.getByTestId('comment')).toContainText(first.item.content_text);
  await page.getByRole('button', {name: 'Try again'}).click();
  await expect(page.getByTestId('comment')).toHaveCount(2);
  const card = page.locator('#comment-800');
  await expect(card.getByTestId('passage-highlight')).toBeVisible();
  await expect(card.getByRole('button', {name: 'Share as image'})).toBeVisible();
  await card.getByTestId('harm-meter').click();
  await expect(page).toHaveURL(/#post-500\/comment-800\?review=overview$/);
  await expect(page.getByRole('dialog')).toHaveAccessibleDescription(/Reply by @reader1/);
  await page.getByRole('dialog').getByRole('link', {name: '@reader1'}).click();
  await expect(card.getByTestId('harm-meter')).toBeFocused();
  const parent = card.getByRole('link', {name: 'Parent post'});
  await parent.click();
  await expect(page.getByTestId('post-card')).toContainText(second.parent.content_text);
  await page.goBack();
  await expect(page.getByTestId('comment')).toHaveCount(2);
  await expect(parent).toBeFocused();
  expect(stats.feedCalls).toBe(0);
  expect(stats.batchCalls).toBe(0);
  expect(stats.reviews).toHaveLength(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
});

test('an archived review links its byline to a profile with a clear empty state', async ({page}) => {
  await mockAPI(page);
  await page.route('**/api/editorial/posts/501/comments/800', route => route.fulfill({json: reply(0)}));
  await page.goto('/#post-501/comment-800?review=overview');
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('link', {name: '@reader1'}).click();
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(/#commenter\/acct:reader1$/);
  await expect(page.getByRole('status')).toHaveText('No flagged replies on file');
  await page.goBack();
  await expect(dialog).toHaveAccessibleDescription(/Reply by @reader1/);
});
