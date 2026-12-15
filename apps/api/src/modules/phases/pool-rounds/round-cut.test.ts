/**
 * Who goes on to round 3 (`round-cut.ts`). Score first: Cleo, cut after round 1, ranks second over
 * the rounds, above Ben and Dan who fought round 2. She never goes on (spec, call 2).
 */
import { describe, expect, it } from 'vitest';
import type { TournamentFormat } from '@myclash/types/tournament-format';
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
    expect(roundCut(afterRound2(), FORMAT, 3, new Set()).entrantIds).toEqual(['ann', 'ben']);
  });

  it('one of round 2 withdrawn: the next of round 2 goes on, never the one cut before', () => {
    expect(roundCut(afterRound2(), FORMAT, 3, new Set(['ben'])).entrantIds).toEqual(['ann', 'dan']);
  });
});
