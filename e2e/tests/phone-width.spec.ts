import { expect, test, type Page } from '@playwright/test';

import {
  addCard,
  cardTitles,
  createBoard,
  dragAnnouncement,
  handleFor,
  openBoard,
  signIn,
} from '../fixtures/app';
import { ANA } from '../fixtures/seed-facts';

/**
 * No page may be wider than a phone. Wide content scrolls inside its own box.
 *
 * That box has to be `position: relative`: screen-reader-only text is absolutely
 * positioned, and without a positioned ancestor it escapes the box and widens the
 * whole page, although nothing visible is out of place.
 *
 * The board's columns do scroll sideways, by design. The page around them does not.
 */
test.use({ viewport: { width: 390, height: 844 } });

async function expectNoSidewaysScroll(page: Page) {
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width, `${page.url()} is wider than the screen`).toBeLessThanOrEqual(390);
}

test('a finger on the handle moves the card, instead of scrolling the page', async ({
  browser,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'only Chromium can be sent real touches');
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  const page = await context.newPage();
  await signIn(page, ANA.email);
  await createBoard(page, `Touch ${Date.now()}`, ['Only']);
  await addCard(page, 'Only', 'First');
  await addCard(page, 'Only', 'Second');

  const from = (await handleFor(page, 'Only', 'First').boundingBox())!;
  const to = (await handleFor(page, 'Only', 'Second').boundingBox())!;
  const x = from.x + from.width / 2;
  const start = from.y + from.height / 2;
  const end = to.y + to.height;
  const touch = await context.newCDPSession(page);
  await touch.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x, y: start }],
  });
  for (let step = 1; step <= 10; step += 1) {
    await touch.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x, y: start + ((end - start) * step) / 10 }],
    });
  }
  await expect(dragAnnouncement(page)).toContainText('2 of 2');
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });

  await expect.poll(() => cardTitles(page, 'Only')).toEqual(['Second', 'First']);
  await context.close();
});

test('the boards list, a board and the status page fit a phone', async ({ page }) => {
  await signIn(page, ANA.email);
  await expectNoSidewaysScroll(page);

  await openBoard(page);
  await expectNoSidewaysScroll(page);
  const columns = page.locator('.board-columns');
  expect(
    await columns.evaluate((el) => el.scrollWidth > el.clientWidth),
    'the columns still scroll inside the board',
  ).toBe(true);

  // Tall enough to use: the panels stacked under the board once left it a sliver.
  const box = await columns.boundingBox();
  expect(box?.height ?? 0, 'the columns keep most of the screen').toBeGreaterThan(400);

  await page.goto('/no-such-page');
  await expect(page.getByRole('link', { name: 'Go to your boards' })).toBeVisible();
  await expectNoSidewaysScroll(page);

  await page.goto('/status');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expectNoSidewaysScroll(page);
});
