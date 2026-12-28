import { PrismaPg } from '@prisma/adapter-pg';

import type { PrismaClient } from './generated/client';

export * from './generated/client';

/** How long a query waits for a free connection, or for Postgres to answer at all. */
const CONNECTION_TIMEOUT_MS = 10_000;

/**
 * What every PrismaClient in this repo is constructed with.
 *
 * The `pg` driver ignores `schema` and `connection_limit` in the URL, which Prisma's
 * own engine used to read, and waits for a connection forever by default.
 */
export function prismaOptions(url = process.env.DATABASE_URL): { adapter: PrismaPg } {
  if (!url) throw new Error('DATABASE_URL is not set');
  const params = new URL(url).searchParams;
  const limit = Number(params.get('connection_limit'));
  return {
    adapter: new PrismaPg(
      {
        connectionString: url,
        connectionTimeoutMillis: CONNECTION_TIMEOUT_MS,
        // The adapter drops time zone offsets, so the session has to be in UTC.
        options: '-c TimeZone=UTC',
        ...(limit > 0 && { max: limit }),
      },
      { schema: params.get('schema') ?? undefined },
    ),
  };
}

/**
 * Prove Postgres answers, or throw a sentence that says why. `$connect()` is not
 * enough: with the `pg` driver it opens nothing and succeeds without a database.
 */
export async function pingDatabase(prisma: Pick<PrismaClient, '$queryRaw'>): Promise<void> {
  try {
    await prisma.$queryRaw`SELECT 1`;
  } catch (err) {
    const { code, meta } = err as {
      code?: string;
      meta?: { driverAdapterError?: { cause?: { originalMessage?: string; kind?: string } } };
    };
    const cause = meta?.driverAdapterError?.cause;
    throw new Error(
      `Cannot reach Postgres: ${cause?.originalMessage ?? cause?.kind ?? code ?? String(err)}`,
      { cause: err },
    );
  }
}

/** Prisma's own code for "no row to update". It has no Postgres error behind it. */
export const PRISMA_NOT_FOUND = 'P2025';

/** Postgres SQLSTATEs the services branch on. */
export const PG_UNIQUE_VIOLATION = '23505';
export const PG_FOREIGN_KEY_VIOLATION = '23503';
export const PG_CHECK_VIOLATION = '23514';
export const PG_SERIALIZATION_FAILURE = '40001';
export const PG_DEADLOCK = '40P01';

/**
 * Names of the invariants declared in `20260807121000_board_invariants` and by
 * Prisma's own `@@unique` attributes.
 *
 * Code that catches a constraint violation looks for these, not for the wording
 * around them. Postgres messages are localised and reworded between versions, and
 * the quoted constraint name is the part that does not change.
 *
 * The two `..._position_key` names are the load-bearing ones: they are what makes
 * a collision *observable*. Without them two cards silently share a position and
 * the board's order becomes whatever the query planner produced, which is not an
 * error anywhere and is wrong everywhere.
 */
export const CARD_POSITION_UNIQUE = 'cards_list_id_position_key';
export const LIST_POSITION_UNIQUE = 'lists_board_id_position_key';
export const CARD_POSITION_FORMAT = 'cards_position_format';
export const LIST_POSITION_FORMAT = 'lists_position_format';
export const LIST_WIP_LIMIT_POSITIVE = 'lists_wip_limit_positive';
export const BOARD_ONE_OWNER = 'board_members_one_owner_per_board';
export const BOARD_MEMBER_UNIQUE = 'board_members_board_id_user_id_key';
export const LABEL_NAME_UNIQUE = 'labels_board_id_name_key';
export const USER_EMAIL_UNIQUE = 'users_email_key';

/**
 * The Postgres error behind a Prisma one.
 *
 * Prisma reports its own code (`P2002` for a unique violation, `P2010` for raw SQL)
 * and keeps the driver's error under `meta`. A guard keyed on the wrong one
 * type-checks, compiles and never fires. Here that costs the whole concurrency
 * design: `moveCard()` retries only when its catch recognises the violation, so a
 * recoverable collision (two people dropping a card into the same gap in the same
 * millisecond) becomes a 500 on the exact path the project exists to handle.
 */
function pgError(err: unknown): { code?: string; kind?: string; message: string } {
  const e = err as {
    code?: string;
    message?: string;
    meta?: {
      driverAdapterError?: {
        cause?: { originalCode?: string; originalMessage?: string; kind?: string };
      };
    };
  } | null;
  const driver = e?.meta?.driverAdapterError?.cause;
  return {
    code: driver?.originalCode ?? e?.code,
    kind: driver?.kind,
    message: driver?.originalMessage ?? e?.message ?? '',
  };
}

/**
 * Postgres did not answer, as opposed to refusing what was asked. A connection that
 * drops under a query arrives as `pg`'s own error, with no code.
 *
 * 57P01 to 57P03 are a server that is stopping or starting; 53300 is one with no
 * connection to spare.
 */
export function isUnavailable(err: unknown): boolean {
  const { code, kind, message } = pgError(err);
  return (
    kind === 'DatabaseNotReachable' ||
    kind === 'ConnectionClosed' ||
    /^(57P0[123]|53300|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EPIPE)$/u.test(code ?? '') ||
    /^(Connection terminated|Client has encountered a connection error|timeout exceeded when trying to connect)/u.test(
      message,
    )
  );
}

function violates(err: unknown, sqlState: string, constraint?: string): boolean {
  const e = pgError(err);
  return e.code === sqlState && (constraint === undefined || e.message.includes(`"${constraint}"`));
}

export function isUniqueViolation(err: unknown, constraint?: string): boolean {
  return violates(err, PG_UNIQUE_VIOLATION, constraint);
}

export function isForeignKeyViolation(err: unknown, constraint?: string): boolean {
  return violates(err, PG_FOREIGN_KEY_VIOLATION, constraint);
}

export function isCheckViolation(err: unknown, constraint?: string): boolean {
  return violates(err, PG_CHECK_VIOLATION, constraint);
}

/** A write that expected an existing row and did not find one. */
export function isNotFound(err: unknown): boolean {
  return pgError(err).code === PRISMA_NOT_FOUND;
}

/**
 * A position collision, specifically.
 *
 * This is the predicate `moveCard()`'s retry loop is built on, and it is
 * deliberately narrower than `isUniqueViolation`. Retrying is only correct for a
 * position collision: re-jittering the key and trying again resolves it. Retrying
 * a duplicate board member, or a duplicate label name, would loop until the
 * attempt ceiling and then report a conflict the user could have been told about
 * immediately.
 */
export function isPositionCollision(err: unknown): boolean {
  return (
    isUniqueViolation(err, CARD_POSITION_UNIQUE) || isUniqueViolation(err, LIST_POSITION_UNIQUE)
  );
}

/**
 * Postgres cancelled the transaction because of another one, and it may be run again.
 *
 * A deadlock is always possible. A serialization failure is not under READ COMMITTED,
 * the default, but the isolation level can be raised on the database.
 */
export function isTransactionConflict(err: unknown): boolean {
  return violates(err, PG_DEADLOCK) || violates(err, PG_SERIALIZATION_FAILURE);
}

/**
 * Any violation that means "someone else got there first", as opposed to "the
 * request was malformed".
 *
 * The distinction matters at the HTTP boundary: the first is a 409 the user can
 * act on, the second is a 400. Collapsing them into a 500 is how a second person
 * joining a board becomes a support ticket.
 */
export function isConflict(err: unknown): boolean {
  return isUniqueViolation(err);
}
