import { describe, expect, it } from 'vitest';

import {
  BOARD_MEMBER_UNIQUE,
  CARD_POSITION_FORMAT,
  CARD_POSITION_UNIQUE,
  isCheckViolation,
  isConflict,
  isForeignKeyViolation,
  isNotFound,
  isPositionCollision,
  isTransactionConflict,
  isUnavailable,
  isUniqueViolation,
  LIST_POSITION_UNIQUE,
  prismaOptions,
} from './index';

/**
 * The shapes below were copied from errors Prisma 7 raised against Postgres 16, by
 * tripping each constraint in `board_invariants` by hand.
 *
 * A guard that never fires is the failure to fear here: `moveCard()`'s retry loop is
 * built on recognising a position collision, and one it fails to recognise becomes a
 * 500 on the exact path this project exists to handle gracefully.
 */
const known = (code: string, originalCode: string, originalMessage: string) => ({
  code,
  message: 'Invalid `prisma.card.update()` invocation',
  meta: { driverAdapterError: { cause: { originalCode, originalMessage } } },
});
const unique = (code: string, index: string) =>
  known(code, '23505', `duplicate key value violates unique constraint "${index}"`);
const POSITION_FORMAT =
  'new row for relation "cards" violates check constraint "cards_position_format"';

/** `P2002` is the typed client, `P2010` is `$executeRaw`. */
describe.each(['P2002', 'P2010'])('a unique violation reported as %s', (code) => {
  it('is a position collision for cards and for lists', () => {
    expect(isPositionCollision(unique(code, CARD_POSITION_UNIQUE))).toBe(true);
    expect(isPositionCollision(unique(code, LIST_POSITION_UNIQUE))).toBe(true);
  });

  it('is told apart by constraint', () => {
    const card = unique(code, CARD_POSITION_UNIQUE);
    expect(isUniqueViolation(card)).toBe(true);
    expect(isUniqueViolation(card, CARD_POSITION_UNIQUE)).toBe(true);
    expect(isUniqueViolation(card, LIST_POSITION_UNIQUE)).toBe(false);
  });

  it('is not a position collision when it is a duplicate member', () => {
    // This is the one that decides between retrying and reporting. Adding the
    // same person to a board twice is a conflict the user must be told about
    // immediately; re-jittering a key and trying again would loop to the attempt
    // ceiling and then report a conflict several hundred milliseconds late.
    const member = unique(code, BOARD_MEMBER_UNIQUE);
    expect(isUniqueViolation(member, BOARD_MEMBER_UNIQUE)).toBe(true);
    expect(isConflict(member)).toBe(true);
    expect(isPositionCollision(member)).toBe(false);
  });
});

/** `P2039` is the typed client, `P2010` is `$executeRaw`. */
describe.each(['P2039', 'P2010'])('a check violation reported as %s', (code) => {
  const error = known(code, '23514', POSITION_FORMAT);

  it('is recognised, by constraint', () => {
    expect(isCheckViolation(error)).toBe(true);
    expect(isCheckViolation(error, CARD_POSITION_FORMAT)).toBe(true);
    expect(isCheckViolation(error, 'lists_position_format')).toBe(false);
  });

  it('is not a unique violation', () => {
    // A malformed position is a bug in the caller and must surface as one. Being
    // caught by a retry loop would turn it into MOVE_RETRY_ATTEMPTS attempts at
    // writing the same invalid key, then a CONFLICT that blames concurrency.
    expect(isUniqueViolation(error)).toBe(false);
    expect(isPositionCollision(error)).toBe(false);
    expect(isConflict(error)).toBe(false);
  });
});

/** `P2034` is the typed client, `P2010` is `$queryRaw`. */
describe.each(['P2034', 'P2010'])('a cancelled transaction reported as %s', (code) => {
  it.each([
    ['40P01', 'deadlock detected'],
    ['40001', 'could not serialize access due to concurrent update'],
  ])('is a conflict to retry, for %s', (sqlState, message) => {
    const error = known(code, sqlState, message);
    expect(isTransactionConflict(error)).toBe(true);
    expect(isPositionCollision(error)).toBe(false);
  });

  it('is not what a duplicate position is', () => {
    expect(isTransactionConflict(unique(code, CARD_POSITION_UNIQUE))).toBe(false);
  });
});

describe('the other classifications', () => {
  it('recognises a foreign key violation', () => {
    // Concretely: deleting a user who authored activity, which is onDelete: Restrict.
    const error = known(
      'P2003',
      '23503',
      'update or delete on table "users" violates foreign key constraint "activities_actor_id_fkey" on table "activities"',
    );
    expect(isForeignKeyViolation(error)).toBe(true);
    expect(isForeignKeyViolation(error, 'activities_actor_id_fkey')).toBe(true);
  });

  it('recognises a missing row, which has no Postgres error behind it', () => {
    const missing = { code: 'P2025', message: 'No record was found for an update.', meta: {} };
    expect(isNotFound(missing)).toBe(true);
    expect(isNotFound(unique('P2002', CARD_POSITION_UNIQUE))).toBe(false);
  });
});

describe('nothing here throws on a value that is not an error', () => {
  it.each([[null], [undefined], ['a string'], [42], [[]], [{}]])('survives %j', (value) => {
    // These predicates run inside catch blocks. A guard that throws while
    // classifying replaces a recoverable collision with an unhandled rejection,
    // which on the gateway takes the socket down with it.
    expect(isUniqueViolation(value)).toBe(false);
    expect(isPositionCollision(value)).toBe(false);
    expect(isTransactionConflict(value)).toBe(false);
    expect(isCheckViolation(value)).toBe(false);
    expect(isNotFound(value)).toBe(false);
    expect(isConflict(value)).toBe(false);
  });
});

describe('prismaOptions', () => {
  it('refuses to start without a URL', () => {
    expect(() => prismaOptions('')).toThrow('DATABASE_URL is not set');
  });
});

describe('isUnavailable', () => {
  const adapter = (cause: object) => ({
    code: 'P2010',
    message: 'x',
    meta: { driverAdapterError: { cause } },
  });

  it.each([
    adapter({ kind: 'DatabaseNotReachable' }),
    adapter({ kind: 'ConnectionClosed' }),
    adapter({ originalCode: '57P01', originalMessage: 'terminating connection' }),
    new Error('Connection terminated unexpectedly'),
    Object.assign(new Error('connect'), { code: 'ECONNREFUSED' }),
  ])('knows that Postgres is away: %o', (error) => {
    expect(isUnavailable(error)).toBe(true);
  });

  it.each([
    adapter({ originalCode: '23505', originalMessage: 'dup' }),
    new Error('boom'),
    null,
    {},
  ])('leaves %o alone', (error) => {
    expect(isUnavailable(error)).toBe(false);
  });
});
