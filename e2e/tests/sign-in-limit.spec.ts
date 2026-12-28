/**
 * The sign-in limit as a visitor meets it, through the web server.
 *
 * The suite's own API has its limits lifted, so this starts a second one with a small budget
 * and a second web server that talks to it.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { join } from 'node:path';
import { expect, test, type Browser } from '@playwright/test';

const ROOT = join(__dirname, '../..');
const API = 'http://127.0.0.1:14305';
const WEB = 'http://localhost:13305';
const LIMIT = 3;
const servers: ChildProcess[] = [];

test.beforeAll(async () => {
  const start = (cwd: string, args: string[], env: Record<string, string>) =>
    servers.push(
      spawn(process.execPath, args, {
        cwd: join(ROOT, cwd),
        env: { ...process.env, ...env },
        stdio: 'ignore',
      }),
    );
  start('apps/api', ['dist/main.js'], {
    PORT: '14305',
    RATE_LIMIT_AUTH: String(LIMIT),
  });
  start('apps/web', ['node_modules/next/dist/bin/next', 'start', '-p', '13305'], {
    API_BASE_URL: API,
    APP_BASE_URL: WEB,
    AUTH_URL: WEB,
  });
  await expect(async () => {
    expect((await fetch(`${API}/health`)).ok).toBe(true);
    expect((await fetch(`${WEB}/login`)).ok).toBe(true);
  }).toPass({ timeout: 30_000 });
});

test.afterAll(async () => {
  for (const server of servers) {
    server.kill();
    if (server.exitCode === null) await once(server, 'exit');
  }
});

async function visitor(browser: Browser, address: string) {
  const context = await browser.newContext({ extraHTTPHeaders: { 'x-forwarded-for': address } });
  const page = await context.newPage();
  await page.goto(`${WEB}/login`);
  return async (password: string) => {
    await page.getByLabel('Email').fill('ana@kanban.local');
    await page.getByLabel('Password').fill(password);
    await Promise.all([
      page.waitForResponse((response) => response.request().method() === 'POST'),
      page.getByRole('button', { name: 'Sign in' }).click(),
    ]);
    return page;
  };
}

test('one visitor using up their attempts leaves the next one theirs', async ({ browser }) => {
  // A fresh address per run: the count lives in Redis for a minute.
  const octet = () => 1 + Math.floor(Math.random() * 250);
  const guess = await visitor(browser, `198.51.${octet()}.${octet()}`);
  for (let n = 0; n < LIMIT; n++) {
    const page = await guess(`wrong-password-${n}`);
    await expect(page.locator('main').getByRole('alert')).toContainText(
      'That email and password do not match.',
    );
  }
  await expect(
    (await guess('wrong-password-again')).locator('main').getByRole('alert'),
  ).toContainText('Too many attempts. Wait a few minutes and try again.');

  const other = await visitor(browser, `203.0.${octet()}.${octet()}`);
  await expect((await other('wrong-password')).locator('main').getByRole('alert')).toContainText(
    'That email and password do not match.',
  );
});
