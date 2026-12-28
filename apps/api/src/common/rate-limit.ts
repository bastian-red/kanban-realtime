/**
 * Two rate-limit buckets, and the guard that decides whose budget a request spends.
 *
 * `RATE_LIMIT_GLOBAL` and `RATE_LIMIT_AUTH` are two different budgets because the
 * requests cost two different amounts. An ordinary board read is a handful of
 * indexed queries; a login runs scrypt, which is memory-hard on purpose and is
 * therefore also a denial-of-service lever pointed at us. One number cannot be
 * right for both, and the tight one has to be the login.
 *
 * `@nestjs/throttler` applies **every** configured throttler to every route, so
 * naming two of them and stopping there would charge each login against the auth
 * budget *and* the global one. The decorators below are the opt-out that makes
 * each controller sit in exactly one bucket, and they exist as named decorators
 * rather than as inline `SkipThrottle` calls so that "which bucket is this route
 * in" is one word at the top of the controller instead of a set difference the
 * reader has to compute.
 *
 * Note what is deliberately absent: a bucket for card moves. A drag is a socket
 * event, not an HTTP request, and it is metered per socket by
 * SOCKET_EVENT_RATE_LIMIT in apps/realtime. Metering the same action twice, in
 * two places, with two numbers that can disagree, is how a board becomes
 * unusable for the one person dragging fastest.
 */
import { Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  InjectThrottlerOptions,
  InjectThrottlerStorage,
  SkipThrottle,
  ThrottlerGuard,
  type ThrottlerModuleOptions,
  type ThrottlerStorage,
} from '@nestjs/throttler';
import { CLIENT_ADDRESS_HEADER, verifyClientAddress, verifyServiceToken } from '@kan/shared/server';
import type { Request } from 'express';
import type { ApiConfig } from '../config/config';
import { API_CONFIG } from '../config/config.module';

export const RATE_BUCKET_GLOBAL = 'global';
export const RATE_BUCKET_AUTH = 'auth';

/** The default for a data route: the global budget only. */
export const OrdinaryRate = (): MethodDecorator & ClassDecorator =>
  SkipThrottle({ [RATE_BUCKET_AUTH]: true });

/** Signup and sign-in verification. The auth budget is far tighter, so it binds. */
export const AuthRate = (): MethodDecorator & ClassDecorator => SkipThrottle({});

/**
 * No budget at all.
 *
 * Only `/health`, which is polled on a fixed interval by something that is not a
 * user. Rate-limiting a health check means the monitor's own traffic eventually
 * reports the service as down, which is a self-inflicted incident.
 */
export const NoRate = (): MethodDecorator & ClassDecorator =>
  SkipThrottle({ [RATE_BUCKET_GLOBAL]: true, [RATE_BUCKET_AUTH]: true });

/**
 * Decides who a request is counted as.
 *
 * Every request reaches this API from the web server, so the address of the connection is
 * the same for everybody and would make one budget of them all. A signed-in person counts as
 * themselves; an anonymous visitor by the address the web server signed; and anybody who
 * calls the API directly by the address they call from.
 *
 * What happens while Redis is away is in `throttle.ts`: the counts move into this process.
 *
 * The constructor is spelled out with explicit injection tokens on purpose. The
 * test lane transpiles with esbuild, which implements `experimentalDecorators`
 * but not `emitDecoratorMetadata`, so an implicit constructor parameter has no
 * `design:paramtypes` entry and Nest injects `undefined` -- at request time, not
 * at boot. Every constructor in this API is written this way.
 */
@Injectable()
export class CallerThrottlerGuard extends ThrottlerGuard {
  constructor(
    @InjectThrottlerOptions() options: ThrottlerModuleOptions,
    @InjectThrottlerStorage() storageService: ThrottlerStorage,
    @Inject(Reflector) reflector: Reflector,
    @Inject(API_CONFIG) private readonly config: Pick<ApiConfig, 'authSecret'>,
  ) {
    super(options, storageService, reflector);
  }

  /** This runs before `ServiceTokenGuard`, so it reads the token for itself. */
  protected override getTracker(request: Request): Promise<string> {
    const [, token] = /^bearer\s+(\S+)$/i.exec(request.headers.authorization ?? '') ?? [];
    const session = token ? verifyServiceToken(token, this.config.authSecret) : undefined;
    if (session?.ok) return Promise.resolve(`user:${session.user.id}`);
    const vouched = verifyClientAddress(
      request.headers[CLIENT_ADDRESS_HEADER],
      this.config.authSecret,
    );
    return super.getTracker(vouched ? { ip: vouched } : request);
  }
}
