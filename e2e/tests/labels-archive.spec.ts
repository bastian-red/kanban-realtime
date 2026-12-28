import { expect, test } from '@playwright/test';

import { addCard, cardIn, column, createBoard, signIn } from '../fixtures/app';
import { ANA } from '../fixtures/seed-facts';

test.beforeEach(async ({ page }) => {
  await signIn(page, ANA.email);
});

test('a label is made, put on a card, taken off and deleted', async ({ page }) => {
  await createBoard(page, `Labels ${Date.now()}`, ['Todo']);
  await addCard(page, 'Todo', 'Needs a label');
  await cardIn(page, 'Todo', 'Needs a label').click();
  await expect(page.getByText('This board has none yet.')).toBeVisible();
  await page.getByRole('button', { name: 'Cancel' }).click();

  for (const name of ['Bug', 'Idea']) {
    await page.getByLabel('New label').fill(name);
    await page.getByRole('button', { name: 'Add label' }).click();
    await expect(page.getByRole('button', { name: `Delete ${name}` })).toBeVisible();
  }

  await cardIn(page, 'Todo', 'Needs a label').click();
  await page.getByLabel('Bug').check();
  await page.getByLabel('Idea').check();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('button', { name: 'Save' })).toHaveCount(0);
  const card = column(page, 'Todo').getByRole('listitem');
  await expect(card).toContainText('BugIdea');
  await expect(page.getByRole('complementary', { name: 'Activity' })).toContainText(
    'edited Needs a label labels',
  );

  await cardIn(page, 'Todo', 'Needs a label').click();
  await page.getByLabel('Bug').uncheck();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(card).not.toContainText('Bug');

  await page.getByRole('button', { name: 'Delete Idea' }).click();
  await expect(page.getByRole('button', { name: 'Keep' })).toBeFocused();
  await page.getByRole('button', { name: 'Yes, delete' }).click();
  await expect(card).not.toContainText('Idea');
  await page.reload();
  await expect(cardIn(page, 'Todo', 'Needs a label')).toBeVisible();
  await expect(card).not.toContainText('Idea');
});

test('an archived list and card come back to the board', async ({ page }) => {
  await createBoard(page, `Restore ${Date.now()}`, ['Todo', 'Doing']);
  for (const title of ['One', 'Two', 'Three']) await addCard(page, 'Todo', title);

  await cardIn(page, 'Todo', 'Two').click();
  await page.getByRole('button', { name: 'Archive Two' }).click();
  await page.getByRole('button', { name: 'Yes, archive' }).click();
  await expect(cardIn(page, 'Todo', 'Two')).toHaveCount(0);

  // Open before the list goes, so the panel has to notice by itself.
  await page.getByRole('button', { name: 'Show archived' }).click();
  await expect(page.getByRole('button', { name: 'Restore Two' })).toBeVisible();
  await page.getByRole('button', { name: 'Archive Todo' }).click();
  await page.getByRole('button', { name: 'Yes, archive' }).click();
  await expect(page.getByText(/a list to restore first/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Restore Two' })).toHaveCount(0);

  await page.getByRole('button', { name: 'Restore Todo' }).click();
  await expect(cardIn(page, 'Todo', 'One')).toBeVisible();
  await page.getByRole('button', { name: 'Restore Two' }).click();
  await expect(page.getByText('Nothing is archived on this board.')).toBeVisible();
  await expect(column(page, 'Todo').locator('.card-title')).toHaveText(['One', 'Two', 'Three']);
});
