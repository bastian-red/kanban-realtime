import { describe, expect, it } from 'vitest';

import { afterSubject } from './activity';

describe('a line of the board history', () => {
  it.each([
    ['card.created', 'Doing', ' to Doing'],
    ['card.archived', 'Doing', ' from Doing'],
    ['card.moved', 'to Done', ' to Done'],
    ['list.renamed', '(was "Doing")', ' (was "Doing")'],
    ['member.added', 'EDITOR', ' as Editor'],
    ['member.role_changed', 'EDITOR to VIEWER', ' from Editor to Viewer'],
    ['member.removed', 'VIEWER', ' (Viewer)'],
    ['card.moved', null, ''],
  ] as const)('%s with %s', (type, detail, text) => {
    expect(afterSubject({ type, detail })).toBe(text);
  });
});
