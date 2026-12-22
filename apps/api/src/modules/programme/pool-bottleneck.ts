import { boutsBeforeRest } from '../schedule/lay-run';

/**
 * Estimate how long a tournament's pool phase actually takes on the grid.
 *
 * The match scheduler uses STRICT pool affinity: each whole pool runs on a
 * single lice (`match-scheduler.ts`), with pools assigned round-robin to lices
 * (pool i → lice `i % liceCount`). So the wall-clock for the phase is driven by
 * the BUSIEST lice — the one with the most minutes of pool bouts and rests — not
 * by the naive `ceil(totalMatches / lices)` (which assumes matches fan freely
 * across lices).
 *
 * Each Pool takes the scheduler's one rest in the middle of its queue
 * (`boutsBeforeRest`, ADR-018): a Pool of one bout has no middle and takes none.
 * A piste with fewer bouts but more Pools can be the busiest.
 *
 * `perPoolCounts` must be in the same order the scheduler assigns pools (pool
 * sort order). Pure: no I/O.
 */
export interface PoolBottleneck {
  /** Minutes the busiest lice needs: its bouts × (length + gap), plus each Pool's rest. */
  minutes: number;
  /** Lices actually occupied = min(pools, parallelLice). */
  licesUsed: number;
}

export function poolBottleneckMinutes(
  perPoolCounts: number[],
  parallelLice: number,
  matchDurationMin: number,
  gapSec: number,
  restMin: number,
): PoolBottleneck {
  const pools = perPoolCounts.filter((c) => c > 0);
  if (pools.length === 0 || parallelLice <= 0) return { minutes: 0, licesUsed: 0 };

  const licesUsed = Math.min(pools.length, parallelLice);
  const perMatchMin = matchDurationMin + gapSec / 60;
  // Round-robin pools onto lices exactly as the scheduler does (pool i → lice
  // i % licesUsed), then take the busiest lice's minutes.
  const perLice = new Array<number>(licesUsed).fill(0);
  pools.forEach((count, i) => {
    const rest = boutsBeforeRest(count) > 0 ? restMin : 0;
    perLice[i % licesUsed]! += count * perMatchMin + rest;
  });
  return { minutes: Math.max(...perLice), licesUsed };
}
