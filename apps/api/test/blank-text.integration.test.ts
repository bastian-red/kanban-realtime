import { sessionUserSchema } from '@kan/shared';
import { hashPassword } from '@kan/shared/server';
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

const BLANK = ' \u200b\u3164 ';

/**
 * A name nobody can see. The database refuses titles of only spaces, and both transports
 * have to refuse them first, or the person gets a server error.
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

  it.each(['   ', '\u00a0', '\u200b', '\u3164'])(
    'is refused as the name of a new account (%j)',
    async (name) => {
      const response = await harness.http
        .post('/auth/signup')
        .send({ name, email: 'blank-signup@test.local', password: 'long-enough-password' });
      expect(response.status).toBe(400);
      expect(response.body.errors).toEqual([{ path: 'name', message: 'A name cannot be blank' }]);
    },
  );

  it('does not lock out an account that already has such a name', async () => {
    const user = await harness.prisma.user.create({
      data: {
        email: `blank-old-${Date.now()}@test.local`,
        name: '   ',
        passwordHash: hashPassword('long-enough-password'),
      },
    });
    const response = await harness.http
      .post('/auth/login')
      .send({ email: user.email, password: 'long-enough-password' });
    await harness.prisma.user.delete({ where: { id: user.id } });
    expect(response.status).toBeLessThan(300);
    expect(sessionUserSchema.parse(response.body).name).toBe('   ');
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
