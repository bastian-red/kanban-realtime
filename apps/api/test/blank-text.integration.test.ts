import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  boot,
  cleanUp,
  connect,
  createBoard,
  createUser,
  emit,
  REALTIME_1,
  type Harness,
  type TestBoard,
  type TestSocket,
  type TestUser,
} from './harness';

const BLANK = '   ';

/**
 * The database refuses a title or a name of only spaces. Both transports have to refuse
 * it first, or the person gets a server error.
 */
describe('text made only of spaces', () => {
  let harness: Harness;
  let owner: TestUser;
  let board: TestBoard;
  let socket: TestSocket;
  let card: { id: string; version: number };

  beforeAll(async () => {
    harness = await boot();
    owner = await createUser(harness.prisma, 'blank');
    board = await createBoard(harness, owner, ['Only']);
    const created = await harness.http
      .post(`/boards/${board.id}/cards`)
      .set('Authorization', owner.auth)
      .send({ listId: board.lists[0]!.id, title: 'Real' })
      .expect(201);
    card = created.body;
    socket = await connect(REALTIME_1, owner, board.id);
  });

  afterAll(async () => {
    socket?.close();
    await cleanUp(harness.prisma, [owner]);
    await harness.close();
  });

  it.each([
    ['a new board', 'post', () => '/boards', () => ({ name: BLANK })],
    ['a board', 'patch', () => `/boards/${board.id}`, () => ({ name: BLANK })],
    ['a new list', 'post', () => `/boards/${board.id}/lists`, () => ({ name: BLANK })],
    [
      'a list',
      'patch',
      () => `/boards/${board.id}/lists/${board.lists[0]!.id}`,
      () => ({ name: BLANK }),
    ],
    [
      'a new card',
      'post',
      () => `/boards/${board.id}/cards`,
      () => ({ listId: board.lists[0]!.id, title: BLANK }),
    ],
    [
      'a card',
      'patch',
      () => `/boards/${board.id}/cards/${card.id}`,
      () => ({ expectedVersion: card.version, title: BLANK }),
    ],
  ] as const)('is refused over HTTP for %s, with a reason', async (_name, method, url, body) => {
    const response = await harness.http[method](url())
      .set('Authorization', owner.auth)
      .send(body());
    expect(response.status).toBe(400);
    expect(response.body.errors[0].message).toMatch(/cannot be blank/);
  });

  it.each([
    ['list.create', () => ({ name: BLANK })],
    ['list.rename', () => ({ listId: board.lists[0]!.id, name: BLANK })],
    ['card.create', () => ({ listId: board.lists[0]!.id, title: BLANK })],
    ['card.update', () => ({ cardId: card.id, expectedVersion: card.version, title: BLANK })],
  ] as const)('is refused over the socket by %s', async (event, payload) => {
    const ack = await emit(socket.socket, event, { boardId: board.id, ...payload() });
    expect(ack.error?.code).toBe('INVALID');
  });
});
