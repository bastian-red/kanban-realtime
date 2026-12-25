import { expect, test } from '@playwright/test';

import { alertBanner, createBoard, signIn } from '../fixtures/app';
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
