import { expect, test, type Page } from '@playwright/test';

import { addCard, cardIn, column, createBoard, signIn } from '../fixtures/app';
import { ANA } from '../fixtures/seed-facts';

/**
 * The server's answer to one thing arriving while the person is already doing the next.
 *
 * A new column is drawn from the board's own event, so its first card can be started before
 * the form that made the column hears that it was saved. These hold that answer back.
 */
const ACKNOWLEDGEMENT = /^43/;

/** Hold every acknowledgement from now on; the returned function lets them through. */
async function holdAnswers(page: Page): Promise<{ hold(): void; release(): void }> {
  let holding = false;
  const held: (() => void)[] = [];
  await page.routeWebSocket(/socket\.io/, (socket) => {
    const server = socket.connectToServer();
    server.onMessage((message) => {
      if (holding && ACKNOWLEDGEMENT.test(String(message))) held.push(() => socket.send(message));
      else socket.send(message);
    });
  });
  return {
    hold: () => (holding = true),
    release: () => {
      holding = false;
      for (const send of held.splice(0)) send();
    },
  };
}

/** A board whose last list is on screen while its form still waits, and a card begun in it. */
async function cardBegunTooSoon(page: Page) {
  const answers = await holdAnswers(page);
  await signIn(page, ANA.email);
  await createBoard(page, `Late ${Date.now()}`, ['One', 'Two', 'Three']);
  answers.hold();
  await page.getByRole('button', { name: /Add a list/ }).click();
  await page.getByLabel('Name of the new list').fill('Four');
  await page.getByRole('button', { name: 'Add list' }).click();
  await expect(column(page, 'Four')).toBeVisible();

  await page.getByRole('button', { name: /Add a card to One/ }).click();
  const title = page.getByLabel(/Title of the new card in One/);
  await expect(title).toBeFocused();
  return {
    title,
    answer: async () => {
      answers.release();
      await expect(page.getByRole('button', { name: /Add a list/ })).toBeVisible();
    },
  };
}

test('a late answer does not take the field away from someone typing', async ({ page }) => {
  const { title, answer } = await cardBegunTooSoon(page);
  await page.keyboard.type('Written before ');
  await answer();
  await page.keyboard.type('and after');
  await expect(title).toHaveValue('Written before and after');
  await page.keyboard.press('Enter');
  await expect(cardIn(page, 'One', 'Written before and after')).toBeVisible();
});

test('a late answer does not lose a click that has begun', async ({ page }) => {
  const { title, answer } = await cardBegunTooSoon(page);
  await title.fill('Clicked in time');
  await page.getByRole('button', { name: 'Add card' }).hover();
  await page.mouse.down();
  await answer();
  await page.mouse.up();
  await expect(cardIn(page, 'One', 'Clicked in time')).toBeVisible();
});

test('an answer on time still gives focus back to the button', async ({ page }) => {
  await signIn(page, ANA.email);
  await createBoard(page, `On time ${Date.now()}`, ['One']);
  await expect(page.getByRole('button', { name: /Add a list/ })).toBeFocused();
  await addCard(page, 'One', 'Then the next');
  await expect(page.getByRole('button', { name: /Add a card to One/ })).toBeFocused();
});
