import { CARD_POSITION_UNIQUE } from '@kan/db';
import { SERVER_EVENTS, type Card, type CardMoved } from '@kan/shared';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  addMember,
  boot,
  cleanUp,
  connect,
  createBoard,
  createUser,
  emit,
  readList,
  REALTIME_1,
  REALTIME_2,
  type Harness,
  type TestBoard,
  type TestSocket,
  type TestUser,
} from './harness';

/**
 * The concurrency proof.
 *
 * This is the property the whole project exists for, and it cannot be proven
 * anywhere else. The gate lane runs `moveCard` against `MemoryRepository`, which
 * is a JavaScript object: it can be made to *simulate* a collision (and is,
 * deterministically, via `collideOnce`), but it cannot refuse a duplicate the way
 * a unique index does, and it has no row locks. What is under test here is
 * Postgres's behaviour and the retry loop's response to it.
 *
 * The mechanism has three parts and they fail differently:
 *
 *   1. `services/ordering` generates a **jittered** key, so two clients naming
 *      the same two neighbours usually get different keys and both land.
 *   2. When the jitter collides anyway, `UNIQUE (list_id, position)` refuses the
 *      second write and `moveCard` re-jitters, up to `MOVE_RETRY_ATTEMPTS`.
 *   3. `SELECT ... FOR UPDATE` on the destination serialises the reads, so the
 *      `reconciled` flag is computed against a stable view.
 *
 * Without (2)'s unique index the collision is not an error anywhere: two cards
 * silently share a position and the column's order becomes whatever the planner
 * returned. That is the failure this file is really about -- wrong everywhere and
 * an error nowhere -- so the index's existence is asserted directly as well.
 */
describe('twenty simultaneous moves into one gap', () => {
  let harness: Harness;
  let owner: TestUser;
  let board: TestBoard;
  let cards: Card[];

  const CARD_COUNT = 20;

  beforeAll(async () => {
    harness = await boot();
    owner = await createUser(harness.prisma, 'racer');
    board = await createBoard(harness, owner, ['Source', 'Target']);

    // Twenty cards in the source column, and two in the target so there is a real
    // gap between two neighbours to compete for -- an empty column has no gap and
    // every key would be generated against `null, null`, which is a different
    // (easier) case.
    for (let index = 0; index < CARD_COUNT; index += 1) {
      await harness.http
        .post(`/boards/${board.id}/cards`)
        .set('Authorization', owner.auth)
        .send({ listId: board.lists[0]!.id, title: `Card ${index}` })
        .expect(201);
    }
    for (const title of ['Anchor top', 'Anchor bottom']) {
      await harness.http
        .post(`/boards/${board.id}/cards`)
        .set('Authorization', owner.auth)
        .send({ listId: board.lists[1]!.id, title })
        .expect(201);
    }

    cards = (await readList(harness, board, owner, board.lists[0]!.id)).cards;
    expect(cards).toHaveLength(CARD_COUNT);
  });

  afterAll(async () => {
    await cleanUp(harness.prisma, [owner]);
    await harness.close();
  });

  it('lands every card, on a distinct position, with nothing lost', async () => {
    const target = await readList(harness, board, owner, board.lists[1]!.id);
    const [top, bottom] = target.cards;

    // All twenty fired before any is awaited. `Promise.all` over already-started
    // requests is what makes them simultaneous; a `for await` loop would test
    // twenty sequential moves, which is not a race and would pass without any of
    // the mechanism above.
    const responses = await Promise.all(
      cards.map((card) =>
        harness.http
          .patch(`/boards/${board.id}/cards/${card.id}/move`)
          .set('Authorization', owner.auth)
          .send({
            expectedVersion: card.version,
            toListId: board.lists[1]!.id,
            afterCardId: top!.id,
            beforeCardId: bottom!.id,
          }),
      ),
    );

    const refused = responses.filter((response) => response.status !== 200);
    expect(
      refused.map((response) => `${response.status} ${JSON.stringify(response.body)}`),
      'every move into a contended gap must succeed; a refusal means the retry ceiling was hit',
    ).toEqual([]);

    const after = await readList(harness, board, owner, board.lists[1]!.id);

    // Nothing lost: the two anchors plus every card that moved.
    expect(after.cards).toHaveLength(CARD_COUNT + 2);

    // Every position distinct. This is what the unique index buys, and without it
    // this assertion is the only thing that would ever notice.
    const positions = after.cards.map((card) => card.position);
    expect(new Set(positions).size, `duplicate positions: ${positions.join(', ')}`).toBe(
      positions.length,
    );

    // And the order is total: what the API returned is what sorting the positions
    // as bytes produces. Postgres's C collation and `sortByPosition` have to agree
    // with each other, or the server and the client render different boards.
    const sorted = [...positions].sort();
    expect(positions).toEqual(sorted);

    // Every card landed strictly between the two anchors, which is where they
    // were all told to go.
    const ids = after.cards.map((card) => card.id);
    expect(ids[0]).toBe(top!.id);
    expect(ids.at(-1)).toBe(bottom!.id);

    // The source column is empty, so no card was quietly left behind by a move
    // that reported success.
    const source = await readList(harness, board, owner, board.lists[0]!.id);
    expect(source.cards).toEqual([]);
  });

  it('has the unique index the retry loop depends on', async () => {
    // Asserted directly, because its absence is silent. Every test above would
    // still pass with the index dropped -- the duplicate-position check would be
    // the only one to fail, and only if the jitter happened to collide during that
    // run, which is a coin flip weighted about 47,000 to 1 against.
    const rows = await harness.prisma.$queryRaw<{ indexname: string }[]>`
      SELECT indexname FROM pg_indexes
      WHERE tablename = 'cards' AND indexname = ${CARD_POSITION_UNIQUE}
    `;
    expect(rows, `${CARD_POSITION_UNIQUE} is missing from the cards table`).toHaveLength(1);
  });

  it('refuses a duplicate position outright, rather than accepting two', async () => {
    // The index doing its job, observed. A board-ops call cannot produce this --
    // it re-jitters and succeeds -- so the write is made underneath it.
    const list = await readList(harness, board, owner, board.lists[1]!.id);
    const [first, second] = list.cards;

    await expect(
      harness.prisma.card.update({
        where: { id: second!.id },
        data: { position: first!.position },
      }),
    ).rejects.toThrow();
  });
});

/**
 * A move from A to B needs rows of both lists, and so does one from B to A. Taken in
 * opposite orders, each waits for the other and Postgres cancels one with 40P01.
 */
describe('opposite moves at the same time', () => {
  let harness: Harness;
  let owner: TestUser;
  let editor: TestUser;
  let board: TestBoard;
  let first: TestSocket;
  let second: TestSocket;

  const PAIRS = 10;

  beforeAll(async () => {
    harness = await boot();
    owner = await createUser(harness.prisma, 'owner');
    editor = await createUser(harness.prisma, 'editor');
  });

  beforeEach(async () => {
    board = await createBoard(harness, owner, ['A', 'B']);
    await addMember(harness, board, editor, 'EDITOR');
    first = await connect(REALTIME_1, owner, board.id);
    second = await connect(REALTIME_2, editor, board.id);
  });

  afterEach(() => {
    first?.close();
    second?.close();
  });

  afterAll(async () => {
    await cleanUp(harness.prisma, [owner, editor]);
    await harness.close();
  });

  async function addCards(listId: string, count: number): Promise<Card[]> {
    for (let index = 0; index < count; index += 1) {
      await harness.http
        .post(`/boards/${board.id}/cards`)
        .set('Authorization', owner.auth)
        .send({ listId, title: `Card ${index}` })
        .expect(201);
    }
    return (await readList(harness, board, owner, listId)).cards;
  }

  const moveToTop = (from: TestSocket, card: Card, toListId: string) =>
    emit(from.socket, 'card.move', {
      boardId: board.id,
      cardId: card.id,
      expectedVersion: card.version,
      toListId,
      afterCardId: null,
      beforeCardId: null,
    });

  it('all succeed, and both gateways broadcast the order the database ends with', async () => {
    const [a, b] = board.lists.map((list) => list.id) as [string, string];
    const fromA = await addCards(a, PAIRS);
    const fromB = await addCards(b, PAIRS);

    const heard = [first, second].map(({ socket }) => {
      const events = new Map<string, CardMoved>();
      socket.on(SERVER_EVENTS.cardMoved, (event: CardMoved) => events.set(event.cardId, event));
      return events;
    });

    const acks = await Promise.all(
      fromA.flatMap((card, index) => [
        moveToTop(first, card, b),
        moveToTop(second, fromB[index]!, a),
      ]),
    );
    expect(acks.filter((ack) => !ack.ok)).toEqual([]);

    const ids = (cards: readonly { id: string }[]) => cards.map((card) => card.id);
    const inA = (await readList(harness, board, owner, a)).cards;
    const inB = (await readList(harness, board, owner, b)).cards;
    expect(ids(inA).sort()).toEqual(ids(fromB).sort());
    expect(ids(inB).sort()).toEqual(ids(fromA).sort());
    for (const cards of [inA, inB]) {
      expect(new Set(cards.map((card) => card.position)).size).toBe(PAIRS);
    }

    for (const events of heard) {
      await vi.waitFor(() => expect(events.size).toBe(PAIRS * 2), 10_000);
      const order = (listId: string) =>
        [...events.values()]
          .filter((event) => event.toListId === listId)
          .sort((left, right) => (left.position < right.position ? -1 : 1))
          .map((event) => event.cardId);
      expect(order(a)).toEqual(ids(inA));
      expect(order(b)).toEqual(ids(inB));
    }
  });

  it('reads the list as the move before it left it', async () => {
    const [a, b] = board.lists.map((list) => list.id) as [string, string];
    const cards = await addCards(a, PAIRS);

    // All of them name an empty list, which is true for exactly one.
    const acks = await Promise.all(cards.map((card) => moveToTop(first, card, b)));
    const reconciled = acks.map((ack) => (ack.data as { reconciled: boolean }).reconciled);
    expect(reconciled.filter((value) => !value)).toHaveLength(1);
  });

  it('retries a move that Postgres cancels to break a deadlock', async () => {
    const [a, b] = board.lists.map((list) => list.id) as [string, string];
    const [card] = await addCards(a, 1);

    // Card first and list second, the reverse of a move. The move waits longer, so
    // it is the one Postgres cancels.
    const { move } = await harness.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM cards WHERE id = ${card!.id} FOR UPDATE`;
      const move = moveToTop(first, card!, b);
      await new Promise((resolve) => setTimeout(resolve, 500));
      await tx.$queryRaw`SELECT id FROM lists WHERE id = ${a} FOR UPDATE`;
      return { move };
    });

    expect(await move).toMatchObject({ ok: true });
    expect((await readList(harness, board, owner, b)).cards).toHaveLength(1);
  });

  it('retries deleting a board that Postgres cancels to break a deadlock', async () => {
    const [card] = await addCards(board.lists[0]!.id, 1);

    // Card first and board second, as an edit does. The delete takes them the other way.
    const { deleted } = await harness.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM cards WHERE id = ${card!.id} FOR UPDATE`;
      const response = harness.http
        .delete(`/boards/${board.id}`)
        .set('Authorization', owner.auth)
        .then((result) => result.status);
      await new Promise((resolve) => setTimeout(resolve, 500));
      await tx.$queryRaw`SELECT id FROM boards WHERE id = ${board.id} FOR KEY SHARE`;
      return { deleted: response };
    });

    expect(await deleted).toBe(200);
    expect(await harness.prisma.board.count({ where: { id: board.id } })).toBe(0);
  });

  /** The three ways to change who is on a board, each against the editor. */
  const memberChanges = [
    [
      'adding',
      (url: string) => harness.http.post(url).send({ email: editor.email, role: 'VIEWER' }),
    ],
    [
      'changing',
      (url: string) => harness.http.patch(`${url}/${editor.id}`).send({ role: 'VIEWER' }),
    ],
    ['removing', (url: string) => harness.http.delete(`${url}/${editor.id}`)],
  ] as const;

  // The board first and the member second, as deleting the board does. The change takes
  // them the other way, and waits longer, so it is the one Postgres cancels.
  it.each(memberChanges)('retries %s a member after a deadlock', async (_name, change) => {
    const { status } = await harness.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM boards WHERE id = ${board.id} FOR UPDATE`;
      const response = change(`/boards/${board.id}/members`)
        .set('Authorization', owner.auth)
        .then((result) => result.status);
      await new Promise((resolve) => setTimeout(resolve, 500));
      await tx.$queryRaw`SELECT id FROM board_members WHERE board_id = ${board.id} FOR UPDATE`;
      return { status: response };
    });
    expect([200, 201]).toContain(await status);
  });

  it.each(memberChanges)(
    'answers 404 to %s a member of a board being deleted',
    async (_name, change) => {
      const { status } = await harness.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM boards WHERE id = ${board.id} FOR UPDATE`;
        const response = change(`/boards/${board.id}/members`)
          .set('Authorization', owner.auth)
          .then((result) => result.status);
        await new Promise((resolve) => setTimeout(resolve, 500));
        await tx.board.delete({ where: { id: board.id } });
        return { status: response };
      });
      expect(await status).toBe(404);
    },
  );
});
