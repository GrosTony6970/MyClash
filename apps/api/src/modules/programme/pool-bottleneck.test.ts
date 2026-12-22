import { describe, expect, it } from 'vitest';
import { scheduleMatches, type SchedulerMatch } from '../schedule/match-scheduler';
import { poolBottleneckMinutes } from './pool-bottleneck';

describe('poolBottleneckMinutes', () => {
  it('drives duration off the busiest lice, not the total / lices', () => {
    // 2 pools of 28, 4 lices, 5-min matches + 10s gap. Strict affinity puts
    // each pool on its own lice → busiest lice = 28 matches, only 2 lices used.
    // (The naive ceil(56/4)=14 estimate would be wrong.)
    const { minutes, licesUsed } = poolBottleneckMinutes([28, 28], 4, 5, 10, 0);
    expect(licesUsed).toBe(2);
    expect(minutes).toBeCloseTo(28 * (5 + 10 / 60), 5);
  });

  it('wraps pools round-robin when pools exceed lices', () => {
    // 6 pools of 10 across 4 lices: lices 0 and 1 each carry pools {0,4} and
    // {1,5} → 20 matches; the busiest lice holds 20.
    const { minutes, licesUsed } = poolBottleneckMinutes([10, 10, 10, 10, 10, 10], 4, 5, 0, 0);
    expect(licesUsed).toBe(4);
    expect(minutes).toBe(20 * 5);
  });

  it('a single pool occupies one lice for its full length', () => {
    const { minutes, licesUsed } = poolBottleneckMinutes([12], 4, 5, 0, 0);
    expect(licesUsed).toBe(1);
    expect(minutes).toBe(12 * 5);
  });

  it('returns zero for no pools or no lices', () => {
    expect(poolBottleneckMinutes([], 4, 5, 10, 10)).toEqual({ minutes: 0, licesUsed: 0 });
    expect(poolBottleneckMinutes([10], 0, 5, 10, 10)).toEqual({ minutes: 0, licesUsed: 0 });
  });

  it('adds one rest per Pool on the piste, and none for a Pool of one bout', () => {
    // Two pistes. Piste 1: Pools of 15 and 1 bouts, one rest. Piste 2: Pools of 15 and 3, two.
    const { minutes } = poolBottleneckMinutes([15, 15, 1, 3], 2, 5, 0, 10);
    expect(minutes).toBe(18 * 5 + 2 * 10);
  });

  it('takes the busiest piste by minutes, not by bouts', () => {
    // Piste 1: Pools of 10 and 1 bouts = 11 bouts, one rest = 21 minutes at one minute a bout.
    // Piste 2: Pools of 3 and 3 bouts = 6 bouts, two rests = 26 minutes.
    const { minutes } = poolBottleneckMinutes([10, 3, 1, 3], 2, 1, 0, 10);
    expect(minutes).toBe(26);
  });
});

/**
 * Suggest sizes a Pools bar with `poolBottleneckMinutes`; Generate lays the same Pools with the
 * scheduler. Both must agree, or Generate reports an overflow on a bar Suggest proposed. Every
 * shape below is laid by the real scheduler and measured: the estimate is the scheduler's length
 * plus one trailing gap (the estimate counts a gap after every bout, the last one included).
 */
describe('poolBottleneckMinutes against the scheduler', () => {
  const START = '2027-05-22T08:00:00.000Z';

  /** One Pool of `fighters`, every pair once, labelled in the order they run. */
  function poolBouts(poolIndex: number, fighters: number, lengthMin: number): SchedulerMatch[] {
    const bouts: SchedulerMatch[] = [];
    for (let a = 0; a < fighters; a++) {
      for (let b = a + 1; b < fighters; b++) {
        bouts.push({
          id: `p${poolIndex}-${a}-${b}`,
          redSideId: `p${poolIndex}-f${a}`,
          blueSideId: `p${poolIndex}-f${b}`,
          estimatedDurationMinutes: lengthMin,
          poolId: `pool-${poolIndex}`,
          poolSortOrder: poolIndex,
          matchNumberLabel: `M${bouts.length + 1}`,
        });
      }
    }
    return bouts;
  }

  function laidMinutes(
    pools: number[],
    pistes: number,
    lengthMin: number,
    gapSec: number,
    rest: number,
  ) {
    const bouts = pools.flatMap((fighters, i) => poolBouts(i, fighters, lengthMin));
    const lices = Array.from({ length: pistes }, (_, i) => ({
      id: `l${i}`,
      name: `Piste ${i + 1}`,
      sortOrder: i,
    }));
    const { scheduledMatches } = scheduleMatches(bouts, lices, {
      startTime: START,
      transitionMinutes: gapSec / 60,
      midRestMinutes: rest,
      poolAffinity: 'strict',
    });
    const lastEnd = Math.max(...scheduledMatches.map((m) => Date.parse(m.estimatedEndAt)));
    return (lastEnd - Date.parse(START)) / 60_000;
  }

  const SHAPES: Array<{ pools: number[]; pistes: number }> = [
    { pools: [5, 5, 5, 5], pistes: 4 },
    { pools: [5, 5, 5, 5], pistes: 2 },
    { pools: [6, 6, 5], pistes: 2 },
    { pools: [7, 4, 4], pistes: 2 },
    { pools: [5, 3, 2, 3], pistes: 2 },
    { pools: [6, 6, 6, 6, 6, 6, 5], pistes: 3 },
    { pools: [4], pistes: 3 },
    { pools: [2, 2, 2], pistes: 1 },
  ];

  for (const { pools, pistes } of SHAPES) {
    for (const rest of [0, 10]) {
      for (const gapSec of [0, 30]) {
        it(`Pools of ${pools.join(', ')} on ${pistes} piste(s), rest ${rest}, gap ${gapSec}s`, () => {
          const boutCounts = pools.map((n) => (n * (n - 1)) / 2);
          const { minutes } = poolBottleneckMinutes(boutCounts, pistes, 5, gapSec, rest);
          expect(minutes).toBeCloseTo(laidMinutes(pools, pistes, 5, gapSec, rest) + gapSec / 60, 6);
        });
      }
    }
  }
});
