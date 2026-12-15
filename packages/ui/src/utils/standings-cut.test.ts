import { describe, expect, it } from 'vitest';
import { cutMarks, lineIndex } from './standings-cut';

const OVERALL = { round: 1, lastRank: 3, poolPlaces: null, final: false };
const BY_PLACE = { round: 1, lastRank: 6, poolPlaces: { whole: 1, shared: 2 }, final: true };
const rows = (...ranks: number[]) => ranks.map((rank) => ({ rank }));

describe('the cut line of a standings table', () => {
  it('overall: under the last of rank 3, a tie at 3 included', () => {
    const marks = cutMarks(OVERALL, { scope: 'overall' }, true)!;
    expect(marks).toEqual({ under: 3, shared: null, final: false });
    expect(lineIndex(rows(1, 2, 3, 3, 5), marks)).toBe(3);
  });

  it('a Pool, by Pool place: under place 1, place 2 marked, final', () => {
    expect(cutMarks(BY_PLACE, { scope: 'pool', round: 1 }, true)).toEqual({
      under: 1,
      shared: 2,
      final: true,
    });
  });

  it('a place 0 puts the line above the first row', () => {
    expect(lineIndex(rows(1, 2), { under: 0, shared: 1, final: false })).toBe(-1);
  });

  it.each([
    ['a table sorted another way', OVERALL, { scope: 'overall' } as const, false],
    ['a Pool, with an overall cut', OVERALL, { scope: 'pool', round: 1 } as const, true],
    ['a Pool of another round', BY_PLACE, { scope: 'pool', round: 2 } as const, true],
    ['no cut', null, { scope: 'overall' } as const, true],
  ])('none for %s', (_, cut, table, ownOrder) => {
    expect(cutMarks(cut, table, ownOrder)).toBeNull();
  });
});
