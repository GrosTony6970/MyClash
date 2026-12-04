import { describe, expect, it } from 'vitest';
import { rowRound } from './sheet-round';

describe('rowRound: the round a sheet row belongs to', () => {
  it('is the row`s own round', () => {
    expect(rowRound({ round_number: 2 })).toBe(2);
  });

  it('is round 1 for a row written before the column existed (null or absent)', () => {
    expect(rowRound({ round_number: null })).toBe(1);
    expect(rowRound({})).toBe(1);
  });
});
