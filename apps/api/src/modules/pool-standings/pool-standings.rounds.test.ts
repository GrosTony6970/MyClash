/**
 * The standings of a Tournament with two pool rounds name the round they read (0313).
 *
 * The story: round 1 had Anna and Ben in Pool 1, Chloé and Dan in Pool 2; Anna and Chloé won and
 * went on. Round 2 is Pool 3, drawn: Chloé beat Anna. An overall table of both rounds would hold
 * Anna and Chloé twice; before, the read asked for "the" Pool phase and failed on two.
 */
import { describe, expect, it } from 'vitest';
import { standings } from './pool-rounds.fixtures';

const ids = (answer: unknown) =>
  ((answer as { rows?: Array<{ entrantId: string }> }).rows ?? []).map((row) => row.entrantId);

describe('the standings of two pool rounds', () => {
  it('overall, round 1 holds the four Fighters of round 1 once each', async () => {
    const answer = await standings('2026-12-15T13:00:00Z').getPoolStandings('t-1', 'overall', 1);
    expect(ids(answer).sort()).toEqual(['anna', 'ben', 'chloe', 'dan']);
  });

  it('overall, the round shown is round 2 once drawn: its two Fighters, Chloé first', async () => {
    const answer = await standings('2026-12-15T13:00:00Z').getPoolStandings(
      't-1',
      'overall',
      'shown',
    );
    expect(ids(answer)).toEqual(['chloe', 'anna']);
  });

  it('overall, the round shown is round 1 while round 2 is only prepared', async () => {
    const answer = await standings(null).getPoolStandings('t-1', 'overall', 'shown');
    expect(ids(answer).sort()).toEqual(['anna', 'ben', 'chloe', 'dan']);
  });

  it('by Pool, every round: each Pool with its round', async () => {
    const answer = await standings('2026-12-15T13:00:00Z').getPoolStandings(
      't-1',
      'by-pool',
      'every',
    );
    const pools = 'pools' in answer ? answer.pools : [];
    expect(pools.map((p) => [p.poolName, p.round, p.rows.length])).toEqual([
      ['Pool 1', 1, 2],
      ['Pool 2', 1, 2],
      ['Pool 3', 2, 2],
    ]);
  });

  it('by Pool, one round: its Pools only', async () => {
    const answer = await standings('2026-12-15T13:00:00Z').getPoolStandings('t-1', 'by-pool', 2);
    const pools = 'pools' in answer ? answer.pools : [];
    expect(pools.map((p) => p.poolName)).toEqual(['Pool 3']);
  });
});
