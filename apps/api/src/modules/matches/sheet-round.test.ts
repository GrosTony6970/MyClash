import { describe, expect, it } from 'vitest';
import { roundOf } from './sheet-round';

describe('roundOf: the round a sheet row belongs to', () => {
  it('is the row`s own round', () => {
    expect(roundOf({ round_number: 2 })).toBe(2);
  });

  it('is round 1 for a row written before the column existed (null or absent)', () => {
    expect(roundOf({ round_number: null })).toBe(1);
    expect(roundOf({})).toBe(1);
  });
});
