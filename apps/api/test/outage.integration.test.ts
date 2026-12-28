import { spawn, type ChildProcess } from 'node:child_process';
import { connect, createServer, type AddressInfo, type Socket } from 'node:net';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { boot, cleanUp, createUser, type Harness, type TestUser } from './harness';

const PORT = 4997;

/** The real server, behind a port a test can close. */
async function proxyTo(url: string) {
  const target = new URL(url);
  const open = new Set<Socket>();
  const server = createServer((client) => {
    const upstream = connect(Number(target.port), target.hostname);
    for (const socket of [client, upstream]) {
      open.add(socket);
      socket.on('error', () => socket.destroy());
      socket.on('close', () => open.delete(socket));
    }
    client.on('close', () => upstream.destroy());
    upstream.on('close', () => client.destroy());
    client.pipe(upstream).pipe(client);
  });
  const listen = (port: number) => new Promise<void>((done) => server.listen(port, done));
  await listen(0);
  const { port } = server.address() as AddressInfo;
  const through = new URL(url);
  through.host = `localhost:${port}`;
  return {
    url: through.href,
    cut: () =>
      new Promise<void>((done) => {
        server.close(() => done());
        for (const socket of open) socket.destroy();
      }),
    restore: () => listen(port),
  };
}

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
    await Promise.all([postgres.cut(), redis.cut()]);
    await cleanUp(harness.prisma, [user]);
    await harness.close();
  });

  it('answers without Redis, and goes back to it alone', async () => {
    await redis.cut();
    await waitForHealth(503);
    expect((await call('/boards')).status).toBe(200);
    await redis.restore();
    await waitForHealth(200);
  });

  it('answers 503 and a reason without Postgres, and recovers alone', async () => {
    await postgres.cut();
    expect(await call('/boards')).toMatchObject({
      status: 503,
      body: { message: expect.stringContaining('cannot reach its database') as string },
    });
    await postgres.restore();
    await waitForHealth(200);
    expect((await call('/boards')).status).toBe(200);
  });

  it('exits with 0 when it is told to stop while both are away', async () => {
    await Promise.all([postgres.cut(), redis.cut()]);
    await waitForHealth(503);
    const started = Date.now();
    api.kill('SIGTERM');
    expect(await exited).toBe(0);
    expect(Date.now() - started).toBeLessThan(10_000);
  });
});
