import { describe, expect, it } from 'vitest';
import { poolStartedOf } from './pool-status';

const bouts = (...statuses: string[]) => statuses.map((status) => ({ status }));

describe('poolStartedOf: has a bout of the Pool started', () => {
  it.each([
    ['no bout', [], false],
    ['every bout still scheduled', ['scheduled', 'scheduled'], false],
    ['a bout voided, none fought', ['voided', 'scheduled'], false],
    ['a bout running', ['running', 'scheduled'], true],
    ['a bout paused', ['paused', 'scheduled'], true],
    ['a bout completed', ['completed', 'scheduled'], true],
  ])('%s', (_, statuses, started) => {
    expect(poolStartedOf(bouts(...statuses))).toBe(started);
  });
});
