import type { Board, BoardArchive, Card, Label } from '@kan/shared';
import { SERVER_EVENTS } from '@kan/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  addMember,
  boot,
  cleanUp,
  connect,
  createBoard,
  createUser,
  REALTIME_1,
  type Harness,
  type TestBoard,
  type TestSocket,
  type TestUser,
} from './harness';

/**
 * Proves: a label made on one tab reaches the others, belongs to one board only, and comes
 * off the cards when it is deleted; and what was archived comes back where it was.
 */
describe('labels and the archive', () => {
  let harness: Harness;
  let owner: TestUser;
  let viewer: TestUser;
  let board: TestBoard;
  let other: TestBoard;
  let watcher: TestSocket;

  beforeAll(async () => {
    harness = await boot();
    owner = await createUser(harness.prisma, 'labels-owner');
    viewer = await createUser(harness.prisma, 'labels-viewer');
    board = await createBoard(harness, owner, ['Todo', 'Doing']);
    other = await createBoard(harness, owner, ['Elsewhere']);
    await addMember(harness, board, viewer, 'VIEWER');
    watcher = await connect(REALTIME_1, viewer, board.id);
  });

  afterAll(async () => {
    watcher?.close();
    await cleanUp(harness.prisma, [owner, viewer]);
    await harness.close();
  });

  const as = (user: TestUser, method: 'get' | 'post' | 'patch' | 'delete', path: string) =>
    harness.http[method](`/boards/${path}`).set('Authorization', user.auth);
  const read = async (): Promise<Board> =>
    (await as(owner, 'get', board.id).expect(200)).body as Board;
  const addCard = async (title: string): Promise<Card> =>
    (
      await as(owner, 'post', `${board.id}/cards`)
        .send({ listId: board.lists[0]!.id, title })
        .expect(201)
    ).body as Card;

  it('gives a new label its own colour, and tells whoever has the board open', async () => {
    const heard = watcher.next<{ label: Label }>(SERVER_EVENTS.labelCreated);
    const made: Label[] = [];
    for (const name of ['Bug', 'Idea']) {
      const answer = await as(owner, 'post', `${board.id}/labels`).send({ name }).expect(201);
      made.push(answer.body as Label);
    }
    expect((await heard).label).toEqual(made[0]);
    expect(made[0]!.colorSlot).not.toBe(made[1]!.colorSlot);

    await as(owner, 'post', `${board.id}/labels`).send({ name: 'Bug' }).expect(409);
    await as(owner, 'post', `${board.id}/labels`).send({ name: '  ' }).expect(400);
    await as(viewer, 'post', `${board.id}/labels`).send({ name: 'Mine' }).expect(403);
  });

  it('comes off the cards when it is deleted, and only from its own board', async () => {
    const label = (await read()).labels.find(({ name }) => name === 'Bug')!;
    const card = await addCard('Labelled');
    await as(owner, 'patch', `${board.id}/cards/${card.id}`)
      .send({ expectedVersion: card.version, labelIds: [label.id] })
      .expect(200);

    // The right label under the wrong board deletes nothing.
    await as(owner, 'delete', `${other.id}/labels/${label.id}`).expect(204);
    await as(viewer, 'delete', `${board.id}/labels/${label.id}`).expect(403);
    const worn = (await read()).lists[0]!.cards.find(({ id }) => id === card.id)!;
    expect(worn.labels.map(({ name }) => name)).toEqual(['Bug']);

    await as(owner, 'delete', `${board.id}/labels/${label.id}`).expect(204);
    const after = await read();
    expect(after.labels.map(({ name }) => name)).toEqual(['Idea']);
    expect(after.lists[0]!.cards.find(({ id }) => id === card.id)!.labels).toEqual([]);
  });

  it('brings back a card, then a list with its cards, in the order they had', async () => {
    const [first, second] = [await addCard('First'), await addCard('Second')];
    const before = (await read()).lists[0]!.cards.map(({ id }) => id);

    await as(owner, 'post', `${board.id}/cards/${first.id}/archive`)
      .send({ expectedVersion: first.version })
      .expect(201);
    const listId = board.lists[0]!.id;
    await as(owner, 'post', `${board.id}/lists/${listId}/archive`).expect(201);
    expect((await read()).lists.map(({ id }) => id)).not.toContain(listId);

    const archive = (await as(viewer, 'get', `${board.id}/archive`).expect(200))
      .body as BoardArchive;
    expect(archive.lists).toMatchObject([{ id: listId, cardCount: before.length - 1 }]);
    expect(archive.cards).toMatchObject([{ id: first.id, listArchived: true }]);

    // A card with no list to go to waits for its list.
    await as(owner, 'post', `${board.id}/cards/${first.id}/restore`).expect(400);
    await as(viewer, 'post', `${board.id}/lists/${listId}/restore`).expect(403);

    const arrived = watcher.next<{ card: Card }>(SERVER_EVENTS.cardCreated);
    await as(owner, 'post', `${board.id}/lists/${listId}/restore`).expect(201);
    expect(before).toContain((await arrived).card.id);
    await as(owner, 'post', `${board.id}/cards/${first.id}/restore`).expect(201);

    const list = (await read()).lists[0]!;
    expect(list.id).toBe(listId);
    expect(list.cards.map(({ id }) => id)).toEqual(before);
    expect(before).toContain(second.id);
  });
});
