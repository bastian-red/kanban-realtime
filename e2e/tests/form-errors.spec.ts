import { expect, test } from '@playwright/test';

import { addCard, alertBanner, cardIn, column, createBoard, signIn } from '../fixtures/app';
import { ANA } from '../fixtures/seed-facts';

/**
 * A form that comes back with an error keeps what was typed. React 19 clears a form's
 * fields after its action runs, error or not; `lib/submit-form.ts` prevents it.
 */
test('a failed sign-in keeps the email', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Email').fill(ANA.email);
  await page.getByLabel('Password').fill('not-the-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(alertBanner(page)).toBeVisible();
  await expect(page.getByLabel('Email')).toHaveValue(ANA.email);
});

test('a refused signup keeps the name and the email', async ({ page }) => {
  await page.goto('/signup');
  await page.getByLabel('Name').fill('Typed Once');
  await page.getByLabel('Email').fill(ANA.email);
  await page.getByLabel('Password').fill('long-enough-password');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(alertBanner(page)).toContainText(/already exists/);
  await expect(page.getByLabel('Name')).toHaveValue('Typed Once');
  await expect(page.getByLabel('Email')).toHaveValue(ANA.email);
});

test('a name nobody can see is refused at sign-up, next to the field', async ({ page }) => {
  await page.goto('/signup');
  const name = page.getByLabel('Name');
  await page.getByLabel('Email').fill('blank-name@kanban.local');
  await page.getByLabel('Password').fill('long-enough-password');

  for (const blank of ['   ', '\u200b', '\u3164']) {
    await name.fill(blank);
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(name).toHaveAccessibleDescription(/A name cannot be blank/);
    await expect(name).toBeFocused();
    await name.fill('Typed again');
    await page.getByLabel('Email').focus();
  }
  await expect(page).toHaveURL(/\/signup$/);
});

test('sign-up shows every refused field in its place', async ({ page }) => {
  await page.goto('/signup');
  await page.getByLabel('Email').fill('ana');
  await page.getByLabel('Password').fill('short');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByLabel('Name')).toHaveAccessibleDescription(/cannot be blank/);
  await expect(page.getByLabel('Email')).toHaveAccessibleDescription(/Enter an email address/);
  await expect(page.getByLabel('Password')).toHaveAccessibleDescription(/at least 10 characters/);
});

test('a refused member keeps the address and the role', async ({ page }) => {
  await signIn(page, ANA.email);
  await createBoard(page, `Members ${Date.now()}`, ['Only']);
  await page.getByLabel('Add someone by email').fill('nobody@kanban.local');
  await page.getByLabel('Role', { exact: true }).selectOption('VIEWER');
  const submit = page.getByRole('button', { name: 'Add member' });
  await submit.click();
  await expect(alertBanner(page)).toBeVisible();
  // The banner shows a moment before the action settles, and a reset lands with the
  // second one. Checking the fields right after the banner would miss it.
  await expect(submit).toBeEnabled();
  await expect(page.getByLabel('Add someone by email')).toHaveValue('nobody@kanban.local');
  await expect(page.getByLabel('Role', { exact: true })).toHaveValue('VIEWER');
});

test('a refused new board keeps the name', async ({ page }) => {
  await signIn(page, ANA.email);
  await page.goto('/boards');
  await page.getByLabel('New board').fill('   ');
  const submit = page.getByRole('button', { name: 'Create board' });
  await submit.click();
  await expect(alertBanner(page)).toContainText(/at least one character/);
  await expect(submit).toBeEnabled();
  await expect(page.getByLabel('New board')).toHaveValue('   ');
});

test('a list or a card of only spaces is refused, and the field stays open', async ({ page }) => {
  await signIn(page, ANA.email);
  await createBoard(page, `Blank ${Date.now()}`, ['Only']);
  await addCard(page, 'Only', 'Real');

  // By its text: after a navigation, Next keeps an alert of its own on the page.
  const refusal = page.getByRole('alert').filter({ hasText: /at least one character/ });
  const refuse = async (field: string, submit: string) => {
    await page.getByLabel(field).fill('   ');
    await page.getByRole('button', { name: submit, exact: true }).click();
    await expect(refusal).toBeVisible();
    await expect(page.getByLabel(field)).toHaveValue('   ');
    await page.getByLabel(field).press('Escape');
    await expect(refusal).toBeHidden();
  };

  await page.getByRole('button', { name: /Add a list/ }).click();
  await refuse('Name of the new list', 'Add list');
  await column(page, 'Only')
    .getByRole('button', { name: /Add a card to Only/ })
    .click();
  await refuse('Title of the new card in Only', 'Add card');
  await expect(cardIn(page, 'Only', 'Real')).toBeVisible();
});
