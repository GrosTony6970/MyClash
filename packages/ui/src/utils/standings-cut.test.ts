import { describe, expect, it } from 'vitest';
import type { StandingsCut } from '@myclash/types/pool-standings';
import { cutLineLabelKey, cutMarks, lineIndex, linesAt } from './standings-cut';

const line = (over: Partial<StandingsCut['lines'][number]>): StandingsCut['lines'][number] => ({
  into: 'next',
  from: 'all',
  lastRank: null,
  poolPlaces: null,
  ...over,
});
const OVERALL: StandingsCut = { round: 1, final: false, lines: [line({ lastRank: 3 })] };
const BY_PLACE: StandingsCut = {
  round: 1,
  final: true,
  lines: [line({ lastRank: 6, poolPlaces: { whole: 1, shared: 2 } })],
};
const rows = (...ranks: number[]) => ranks.map((rank) => ({ rank }));

describe('the cut line of a standings table', () => {
  it('overall: under the last of rank 3, a tie at 3 included', () => {
    const marks = cutMarks(OVERALL, { scope: 'overall' }, true);
    expect(marks).toEqual([{ under: 3, shared: null, final: false, into: 'next' }]);
    expect(lineIndex(rows(1, 2, 3, 3, 5), marks[0]!)).toBe(3);
  });

  it('a Pool, by Pool place: under place 1, place 2 marked, final', () => {
    expect(cutMarks(BY_PLACE, { scope: 'pool', round: 1 }, true)).toEqual([
      { under: 1, shared: 2, final: true, into: 'next' },
    ]);
  });

  it('a place 0 puts the line above the first row', () => {
    expect(lineIndex(rows(1, 2), { under: 0, shared: 1, final: false, into: 'next' })).toBe(-1);
  });

  it.each([
    ['a table sorted another way', OVERALL, { scope: 'overall' } as const, false],
    ['a Pool, with an overall cut', OVERALL, { scope: 'pool', round: 1 } as const, true],
    ['a Pool of another round', BY_PLACE, { scope: 'pool', round: 2 } as const, true],
    ['no cut', null, { scope: 'overall' } as const, true],
  ])('none for %s', (_, cut, table, ownOrder) => {
    expect(cutMarks(cut, table, ownOrder)).toEqual([]);
  });
});

// S2 part 3, Task 11: 16 go Upper, then 16 Lower; by Pool place, each level's Pools have theirs.
describe('the cut lines of a round with levels', () => {
  const TIERS: StandingsCut = {
    round: 1,
    final: false,
    lines: [
      line({ into: 'upper', from: 'upper', lastRank: 16, poolPlaces: { whole: 2, shared: null } }),
      line({ into: 'lower', from: 'lower', lastRank: 32, poolPlaces: { whole: 3, shared: 4 } }),
      line({ into: 'lower', from: 'upper', lastRank: null, poolPlaces: null }),
    ],
  };

  it('overall: one mark per line that has a rank', () => {
    expect(cutMarks(TIERS, { scope: 'overall' }, true).map((m) => [m.under, m.into])).toEqual([
      [16, 'upper'],
      [32, 'lower'],
    ]);
  });

  it("a Pool: the lines of its level's Pools only", () => {
    const of = (tier: 'upper' | 'lower') =>
      cutMarks(TIERS, { scope: 'pool', round: 1, tier }, true).map((m) => [m.under, m.into]);
    expect(of('upper')).toEqual([[2, 'upper']]);
    expect(of('lower')).toEqual([[3, 'lower']]);
  });

  it('linesAt: the marks after each row, in order', () => {
    const marks = cutMarks(TIERS, { scope: 'overall' }, true);
    const at = linesAt(rows(...Array.from({ length: 40 }, (_, i) => i + 1)), marks);
    expect([...at.entries()].map(([i, m]) => [i, m.map((x) => x.into)])).toEqual([
      [15, ['upper']],
      [31, ['lower']],
    ]);
  });

  it('each line its own words', () => {
    expect(['next', 'upper', 'lower'].map((into) => cutLineLabelKey(into as never))).toEqual([
      'common.standingsCut.goOn',
      'common.standingsCut.toUpper',
      'common.standingsCut.toLower',
    ]);
  });
});
