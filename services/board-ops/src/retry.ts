import { isPositionCollision, isTransactionConflict } from '@kan/db';

import { conflict } from './errors';

/** From MOVE_RETRY_ATTEMPTS in both apps. */
export const DEFAULT_MAX_ATTEMPTS = 5;

/**
 * Run a transaction again when Postgres refused it because of another one: a position
 * collision, a deadlock or a serialization failure. Each of them rolled everything
 * back, so a new attempt reads the board as it is now.
 *
 * Everything else surfaces at once. Trying again cannot fix a STALE, and looping over
 * one would blame concurrency for it. The ceiling makes a stuck write fail with a
 * named error instead of spinning.
 */
export async function withRetry<T>(
  maxAttempts: number,
  run: (attempt: number) => Promise<T>,
): Promise<T> {
  let last: unknown = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await run(attempt);
    } catch (error) {
      if (!isPositionCollision(error) && !isTransactionConflict(error)) throw error;
      last = error;
    }
  }
  throw conflict(
    `Could not save the change after ${maxAttempts} attempts. ` +
      `Last error: ${last instanceof Error ? last.message : String(last)}`,
  );
}
