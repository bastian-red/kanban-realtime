import type { ExecutionContext, Type } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { ThrottlerModuleOptions } from '@nestjs/throttler';
import { CLIENT_ADDRESS_HEADER, mintServiceToken, signClientAddress } from '@kan/shared/server';
import Redis from 'ioredis';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AuthController } from '../auth/auth.controller';
import { BoardsController } from '../boards/boards.controller';
import { loadConfig } from '../config/config';
import { CallerThrottlerGuard } from './rate-limit';
import { throttlerOptions, type FallbackThrottlerStorage } from './throttle';

const secret = 'test-secret-at-least-16-chars';

interface Caller {
  /** The visitor the web server vouches for. */
  visitor?: string;
  email?: string;
  user?: string;
  headers?: Record<string, string>;
}

/**
 * The guard and the documented budgets, on the real routes. Everybody arrives from the web
 * server's address, and nothing answers for Redis, so the guard counts by itself.
 */
describe('rate limits', () => {
  let storage: FallbackThrottlerStorage;
  let guard: CallerThrottlerGuard;

  beforeEach(async () => {
    const { rateLimits } = loadConfig({
      AUTH_SECRET: secret,
      DATABASE_URL: 'postgresql://u:p@localhost:5432/x',
      REDIS_URL: 'redis://localhost:6379',
    });
    const redis = new Redis({ lazyConnect: true, enableOfflineQueue: false });
    const options = throttlerOptions(rateLimits, redis) as ThrottlerModuleOptions & {
      storage: FallbackThrottlerStorage;
    };
    storage = options.storage;
    guard = new CallerThrottlerGuard(options, storage, new Reflector(), { authSecret: secret });
    await guard.onModuleInit();
  });
  afterEach(() => storage.onApplicationShutdown());

  /** How many requests in a row a route answers before it refuses. */
  async function allowed<T>(
    controller: Type<T>,
    route: keyof T & string,
    { visitor, email, user, headers }: Caller = {},
  ): Promise<number> {
    const request = {
      ip: '10.0.0.1',
      body: { email },
      headers: {
        authorization:
          user && `Bearer ${mintServiceToken({ id: user, email: 'a@x.co', name: 'A' }, secret)}`,
        [CLIENT_ADDRESS_HEADER]: visitor && signClientAddress(visitor, secret),
        ...headers,
      },
    };
    const context = {
      getHandler: () => controller.prototype[route],
      getClass: () => controller,
      switchToHttp: () => ({
        getRequest: () => request,
        getResponse: () => ({ header() {} }),
      }),
    } as unknown as ExecutionContext;
    for (let n = 0; n < 1000; n++) {
      try {
        await guard.canActivate(context);
      } catch {
        return n;
      }
    }
    return Infinity;
  }

  it('gives each signed-in person their own budget', async () => {
    expect(await allowed(BoardsController, 'list', { user: 'ana' })).toBe(240);
    expect(await allowed(BoardsController, 'list', { user: 'ben' })).toBe(240);
  });

  it('gives each visitor their own sign-ins and sign-ups', async () => {
    const login = (visitor: string, email: string) =>
      allowed(AuthController, 'login', { visitor, email });
    expect(await login('198.51.100.1', 'ana@x.co')).toBe(10);
    expect(await login('198.51.100.2', 'ben@x.co')).toBe(10);
    expect(await login('198.51.100.1', 'cat@x.co')).toBe(0);
    expect(await allowed(AuthController, 'signup', { visitor: '198.51.100.1' })).toBe(10);
    expect(await allowed(AuthController, 'signup', { visitor: '198.51.100.2' })).toBe(10);
  });

  it('counts the sign-ins to one account from every address together', async () => {
    let total = 0;
    for (let n = 1; n <= 5; n++) {
      const email = n % 2 ? 'Ana@x.co ' : 'ana@x.co';
      total += await allowed(AuthController, 'login', { visitor: `198.51.100.${n}`, email });
    }
    expect(total).toBe(20);
  });

  it('does not believe an address nobody signed', async () => {
    const forged = { [CLIENT_ADDRESS_HEADER]: 'v1;198.51.100.7;1;AAAA' };
    expect(await allowed(AuthController, 'signup')).toBe(10);
    expect(await allowed(AuthController, 'signup', { headers: forged })).toBe(0);
  });
});
