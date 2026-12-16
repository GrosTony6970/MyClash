import { describe, expect, it } from 'vitest';
import type { ScheduleMatch } from './schedule-types';
import { unscheduledPoolsOf } from './unscheduled-pools';

const bout = (pool: number, round = 1, tournamentName = 'Longsword') =>
  ({
    id: `m-${tournamentName}-${pool}`,
    poolId: `p-${tournamentName}-${pool}`,
    poolName: `Pool ${pool}`,
    poolRound: round,
    tournamentName,
  }) as ScheduleMatch;

describe("the schedule's unscheduled Pools", () => {
  it('twelve Pools: by their number, Pool 2 before Pool 10', () => {
    const pools = unscheduledPoolsOf([12, 3, 10, 1, 11, 2, 9, 4, 8, 5, 7, 6].map((n) => bout(n)));
    expect(pools.map((p) => p.poolName)).toEqual(
      Array.from({ length: 12 }, (_, i) => `Pool ${i + 1}`),
    );
  });

  it('by Tournament, then by number: the rounds follow, numbered on', () => {
    const pools = unscheduledPoolsOf([
      bout(5, 2),
      bout(1, 1, 'Sabre'),
      bout(4, 1),
      bout(10, 2),
      { ...bout(3), poolRound: undefined },
    ]);
    expect(pools.map((p) => [p.tournamentName, p.poolRound, p.poolName])).toEqual([
      ['Longsword', 1, 'Pool 3'],
      ['Longsword', 1, 'Pool 4'],
      ['Longsword', 2, 'Pool 5'],
      ['Longsword', 2, 'Pool 10'],
      ['Sabre', 1, 'Pool 1'],
    ]);
  });

  // S2 part 3, Task 14: the block names its Pool's level.
  it("each block carries its Pool's level, none for a Pool with no level", () => {
    const pools = unscheduledPoolsOf([{ ...bout(7, 2), poolTier: 'lower' }, bout(1)]);
    expect(pools.map((p) => [p.poolName, p.poolTier])).toEqual([
      ['Pool 1', null],
      ['Pool 7', 'lower'],
    ]);
  });
});
