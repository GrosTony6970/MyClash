/**
 * Who goes on to round 3 (`round-cut.ts`). Score first: Cleo, cut after round 1, ranks second over
 * the rounds, above Ben and Dan who fought round 2. She never goes on (spec, call 2).
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_FORMAT, type TournamentFormat } from '@myclash/types/tournament-format';
import type { RankingAfter } from '../../pool-standings/pool-rounds.service';
import { oneRoundAfter } from '../ranking-after.fixtures';
import { roundCut } from './round-cut';

const ORDER: Array<[string, number]> = [
  ['ann', 2],
  ['cleo', 1],
  ['ben', 2],
  ['dan', 2],
];
const FORMAT: TournamentFormat = {
  ...DEFAULT_FORMAT,
  poolRounds: 3,
  cuts: [
    { goOn: 3, by: 'overall', tiers: null },
    { goOn: 2, by: 'overall', tiers: null },
  ],
  ranking: 'score-first',
};

function afterRound2(): RankingAfter {
  const base = oneRoundAfter(
    ORDER.map(([id]) => id),
    [{ poolId: 'pool-5', ids: ['ann', 'ben', 'dan'] }],
  );
  return {
    ...base,
    round: 2,
    rows: base.rows.map((row, i) => ({ ...row, lastRound: ORDER[i]![1] })),
  };
}

describe('roundCut', () => {
  it('a Fighter cut before keeps her rank and never goes on', () => {
    expect(roundCut(afterRound2(), FORMAT, 3, new Set()).upper).toEqual(['ann', 'ben']);
  });

  it('one of round 2 withdrawn: the next of round 2 goes on, never the one cut before', () => {
    expect(roundCut(afterRound2(), FORMAT, 3, new Set(['ben'])).upper).toEqual(['ann', 'dan']);
  });

  // S2 part 3: the cut after round 2 has levels: 2 go Upper, everyone else of round 2 Lower.
  it('a cut with levels: Upper and Lower', () => {
    const tiered: TournamentFormat = {
      ...FORMAT,
      cuts: [
        FORMAT.cuts[0]!,
        { goOn: 2, by: 'overall', tiers: { lower: null, back: { way: 'places' } } },
      ],
    };
    const field = roundCut(afterRound2(), tiered, 3, new Set());
    expect(field.upper).toEqual(['ann', 'ben']);
    expect(field.lower).toEqual(['dan']);
  });

  it("round 3 reads the way back of round 2's levels: places, the Upper of round 2 alone", () => {
    // Round 2 was drawn with levels (the cut after round 1): ann and ben Upper, dan Lower. Three
    // go on to round 3, but places only lets the Upper level alone go on.
    const placesAfterRound1: TournamentFormat = {
      ...FORMAT,
      cuts: [
        { goOn: 2, by: 'overall', tiers: { lower: null, back: { way: 'places' } } },
        { goOn: 3, by: 'overall', tiers: null },
      ],
    };
    const tierOf = new Map([
      ['ann', 'upper'],
      ['ben', 'upper'],
      ['dan', 'lower'],
    ] as const);
    const after = afterRound2();
    const rows = after.rows.map((row) => {
      const tier = tierOf.get(row.entrantId as 'ann');
      return tier ? { ...row, tier } : row;
    });
    expect(roundCut({ ...after, rows }, placesAfterRound1, 3, new Set()).upper).toEqual([
      'ann',
      'ben',
    ]);
  });

  it('a pick per part: the stored pick of a part 2 draw is the pick of the first part', () => {
    expect(() => roundCut(afterRound2(), FORMAT, 3, new Set(), [['dan']])).toThrow();
  });
});
