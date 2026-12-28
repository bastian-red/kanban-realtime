import { describe, expect, it } from 'vitest';

import { formatWhen } from './when';

const NOW = new Date('2026-08-01T22:30:00Z'); // 00:30 on 2 August in Madrid.

describe('formatWhen', () => {
  it.each([
    ['2026-08-01T22:05:00Z', 'Europe/Madrid', '00:05'],
    ['2026-08-01T21:55:00Z', 'Europe/Madrid', 'Aug 1, 23:55'],
    ['2026-08-01T21:55:00Z', 'America/Santiago', '17:55'],
    ['2025-12-31T07:05:00Z', 'Europe/Madrid', 'Dec 31, 2025, 08:05'],
  ])('%s in %s reads %s', (iso, zone, text) => {
    expect(formatWhen(iso, zone, NOW)).toBe(text);
  });
});
