import { spawn, type ChildProcess } from 'node:child_process';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { boot, cleanUp, createUser, type Harness, type TestUser } from './harness';
import { proxyTo } from './proxy';

const PORT = 4997;

/** The compiled API, as a deploy runs it, while Redis or Postgres is away. */
describe('the API during an outage', () => {
  let harness: Harness;
  let user: TestUser;
  let api: ChildProcess;
  let exited: Promise<number | null>;
  let postgres: Awaited<ReturnType<typeof proxyTo>>;
  let redis: Awaited<ReturnType<typeof proxyTo>>;

  const call = async (path: string) => {
    const response = await fetch(`http://localhost:${PORT}${path}`, {
      headers: { authorization: user.auth },
      signal: AbortSignal.timeout(15_000),
    });
    return { status: response.status, body: (await response.json()) as unknown };
  };
  const waitForHealth = (status: number) =>
    vi.waitFor(async () => expect((await call('/health')).status).toBe(status), {
      timeout: 20_000,
      interval: 200,
    });

  beforeAll(async () => {
    harness = await boot();
    user = await createUser(harness.prisma, 'outage');
    postgres = await proxyTo(process.env.DATABASE_URL!);
    redis = await proxyTo(process.env.REDIS_URL!);
    api = spawn('node', [join(__dirname, '../dist/main.js')], {
      env: {
        ...process.env,
        PORT: String(PORT),
        // The lane lifts these. Here the documented one is what is being tested.
        RATE_LIMIT_AUTH: '10',
        DATABASE_URL: postgres.url,
        REDIS_URL: redis.url,
      },
      stdio: 'ignore',
    });
    exited = new Promise((resolve) => api.once('exit', resolve));
    await waitForHealth(200);
  });

  afterAll(async () => {
    api.kill('SIGKILL');
    postgres.cut();
    redis.cut();
    await cleanUp(harness.prisma, [user]);
    await harness.close();
  });

  it('answers without Redis, and goes back to it alone', async () => {
    redis.cut();
    await waitForHealth(503);
    expect((await call('/boards')).status).toBe(200);
    await redis.restore();
    await waitForHealth(200);
  });

  it('answers while Redis holds the connection and says nothing', async () => {
    redis.freeze();
    const started = Date.now();
    expect((await call('/boards')).status).toBe(200);
    expect(Date.now() - started).toBeLessThan(5_000);
    redis.thaw();
    await waitForHealth(200);
  });

  it('still limits the sign-in without Redis', async () => {
    redis.cut();
    await waitForHealth(503);
    const statuses: number[] = [];
    for (let n = 0; n < 11; n++) {
      const response = await fetch(`http://localhost:${PORT}/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: `nobody${n}@test.local`, password: 'not the password' }),
      });
      statuses.push(response.status);
    }
    expect(statuses).toEqual([...Array<number>(10).fill(401), 429]);
    await redis.restore();
    await waitForHealth(200);
  });

  it('answers 503 and a reason without Postgres, and recovers alone', async () => {
    postgres.cut();
    expect(await call('/boards')).toMatchObject({
      status: 503,
      body: { message: expect.stringContaining('cannot reach its database') as string },
    });
    await postgres.restore();
    await waitForHealth(200);
    expect((await call('/boards')).status).toBe(200);
  });

  it('exits with 0 when it is told to stop while both are away', async () => {
    postgres.cut();
    redis.cut();
    await waitForHealth(503);
    const started = Date.now();
    api.kill('SIGTERM');
    expect(await exited).toBe(0);
    expect(Date.now() - started).toBeLessThan(10_000);
  });
});
