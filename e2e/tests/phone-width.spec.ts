import { expect, test, type Page } from '@playwright/test';

import { openBoard, signIn } from '../fixtures/app';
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

  await page.goto('/status');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expectNoSidewaysScroll(page);
});
