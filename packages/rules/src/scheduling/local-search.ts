/**
 * packages/rules/src/scheduling/local-search.ts
 *
 * Local search optimizer for pool assignments.
 * ARCHITECTURE.md §11quater.1: "Iterate K = max(50, fighters * 2) times:
 * pick a random pair of fighters in different pools; if swapping reduces
 * total cost, accept."
 *
 * Pure function — no DB, no I/O. Uses a seeded PRNG for determinism.
 */
import { pairKey } from './pair-key';
import type { Fighter, PoolAssignment } from './snake-seeding';

export interface PoolAssignmentSettings {
  enforceSchoolSeparation: boolean;
  schoolSeparationStrictness: 'soft' | 'strict';
  enforceSkillBalance: boolean;
}

/**
 * The costs of a pool round's draw (S2 part 2), beside the club and skill ones. A pair that met
 * in an earlier round costs as a pair of one club (100), so a neighbour swap (60, below) is worth
 * parting it and a swap two rows away (240) is not. A Fighter in a slot whose `row` is not her
 * `homeRow` costs 30 × the difference squared. Without them the search is Generate Pools' own.
 */
export interface RoundCosts {
  /** Each pair that met, as `pairKey(a, b)`. */
  metPairs?: ReadonlySet<string>;
}

export interface CostReport {
  totalCost: number;
  sameClubPairsPerPool: Array<{ poolIndex: number; count: number; pairs: string[][] }>;
  skillVariance: number;
  schoolSeparationSatisfied: boolean;
  skillBalanceSatisfied: boolean;
}

// ── Cost function ─────────────────────────────────────────────────────────────

/**
 * Compute the total cost of a pool assignment.
 * Lower is better.
 *
 * Cost = (school_weight × same_club_pairs) + (skill_weight × skill_variance)
 */
export function computeCost(
  assignments: PoolAssignment[],
  fighters: Fighter[],
  poolCount: number,
  settings: PoolAssignmentSettings,
  costs: RoundCosts = {},
): number {
  const fighterMap = new Map(fighters.map((f) => [f.entrantId, f]));
  const pools: Fighter[][] = Array.from({ length: poolCount }, () => []);

  for (const a of assignments) {
    const f = fighterMap.get(a.entrantId);
    if (f) pools[a.poolIndex]?.push(f);
  }

  let cost = 0;

  // School separation cost
  if (settings.enforceSchoolSeparation) {
    for (const pool of pools) {
      const clubCounts = new Map<string, number>();
      for (const f of pool) {
        if (f.clubId) {
          clubCounts.set(f.clubId, (clubCounts.get(f.clubId) ?? 0) + 1);
        }
      }
      for (const count of clubCounts.values()) {
        if (count > 1) {
          // Each same-club pair costs 100
          cost += ((count * (count - 1)) / 2) * 100;
        }
      }
    }
  }

  // Skill balance cost
  if (settings.enforceSkillBalance) {
    const poolMeans = pools.map((pool) => {
      const rated = pool.filter((f) => f.skillRating !== null);
      if (rated.length === 0) return 0;
      return rated.reduce((sum, f) => sum + (f.skillRating ?? 0), 0) / rated.length;
    });

    const overallMean = poolMeans.reduce((s, m) => s + m, 0) / poolMeans.length;
    const variance = poolMeans.reduce((s, m) => s + (m - overallMean) ** 2, 0) / poolMeans.length;
    cost += variance;
  }

  return cost + roundCost(assignments, pools, fighterMap, costs);
}

/** The pairs that met, and the slots away from their home rows (`RoundCosts`). */
function roundCost(
  assignments: readonly PoolAssignment[],
  pools: readonly Fighter[][],
  fighterMap: ReadonlyMap<string, Fighter>,
  { metPairs }: RoundCosts,
): number {
  let cost = 0;
  if (metPairs && metPairs.size > 0) {
    for (const pool of pools) {
      for (let i = 0; i < pool.length; i++) {
        for (let j = i + 1; j < pool.length; j++) {
          if (metPairs.has(pairKey(pool[i]!.entrantId, pool[j]!.entrantId))) cost += 100;
        }
      }
    }
  }
  for (const slot of assignments) {
    const home = fighterMap.get(slot.entrantId)?.homeRow;
    if (slot.row !== undefined && home !== undefined) cost += 30 * (slot.row - home) ** 2;
  }
  return cost;
}

// ── Seeded PRNG (deterministic) ───────────────────────────────────────────────

/**
 * Deterministic PRNG. Exported because bracket R1 `random` seeding needs the
 * same guarantee pool local-search does: a draw nobody can re-derive is not
 * defensible after a dispute, so the caller stores the seed alongside the
 * result and can replay it.
 */
export function mulberry32(seed: number) {
  return function () {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ── Local search ──────────────────────────────────────────────────────────────

/**
 * Improve pool assignments via local search.
 * Deterministic: same inputs always produce same output.
 *
 * @param assignments  Initial assignments (from snake seeding)
 * @param fighters     Fighter list with skill ratings
 * @param poolCount    Number of pools
 * @param settings     Constraint settings
 * @param iterations   Number of swap attempts (default: max(50, fighters.length * 2))
 * @param seed         PRNG seed for determinism (default: 42)
 * @param costs        A pool round's costs (`RoundCosts`); none for Generate Pools
 */
export function localSearch(
  assignments: PoolAssignment[],
  fighters: Fighter[],
  poolCount: number,
  settings: PoolAssignmentSettings,
  iterations?: number,
  seed = 42,
  costs: RoundCosts = {},
): PoolAssignment[] {
  const K = iterations ?? Math.max(50, fighters.length * 2);
  const rng = mulberry32(seed);

  let current = [...assignments];
  let currentCost = computeCost(current, fighters, poolCount, settings, costs);

  for (let i = 0; i < K; i++) {
    // Pick two random fighters from different pools
    const idxA = Math.floor(rng() * current.length);
    let idxB = Math.floor(rng() * current.length);

    // Ensure different pools
    let attempts = 0;
    while (current[idxA]?.poolIndex === current[idxB]?.poolIndex && attempts < 10) {
      idxB = Math.floor(rng() * current.length);
      attempts++;
    }

    if (current[idxA]?.poolIndex === current[idxB]?.poolIndex) continue;

    // Try swap: each Fighter takes the other's slot, its Pool and its row.
    const candidate = [...current];
    const a = candidate[idxA]!;
    const b = candidate[idxB]!;
    candidate[idxA] = { ...b, entrantId: a.entrantId };
    candidate[idxB] = { ...a, entrantId: b.entrantId };

    const candidateCost = computeCost(candidate, fighters, poolCount, settings, costs);

    if (candidateCost < currentCost) {
      current = candidate;
      currentCost = candidateCost;
    }
  }

  return current;
}

// ── Cost report ───────────────────────────────────────────────────────────────

export function buildCostReport(
  assignments: PoolAssignment[],
  fighters: Fighter[],
  poolCount: number,
  settings: PoolAssignmentSettings,
): CostReport {
  const fighterMap = new Map(fighters.map((f) => [f.entrantId, f]));
  const pools: Fighter[][] = Array.from({ length: poolCount }, () => []);

  for (const a of assignments) {
    const f = fighterMap.get(a.entrantId);
    if (f) pools[a.poolIndex]?.push(f);
  }

  // Same-club pairs per pool
  const sameClubPairsPerPool = pools.map((pool, poolIndex) => {
    const byClub = new Map<string, Fighter[]>();
    for (const f of pool) {
      if (f.clubId) {
        const existing = byClub.get(f.clubId) ?? [];
        existing.push(f);
        byClub.set(f.clubId, existing);
      }
    }

    let count = 0;
    const pairs: string[][] = [];
    for (const clubFighters of byClub.values()) {
      if (clubFighters.length > 1) {
        for (let i = 0; i < clubFighters.length; i++) {
          for (let j = i + 1; j < clubFighters.length; j++) {
            count++;
            pairs.push([clubFighters[i]!.entrantId, clubFighters[j]!.entrantId]);
          }
        }
      }
    }
    return { poolIndex, count, pairs };
  });

  // Skill variance
  const poolMeans = pools.map((pool) => {
    const rated = pool.filter((f) => f.skillRating !== null);
    if (rated.length === 0) return 0;
    return rated.reduce((sum, f) => sum + (f.skillRating ?? 0), 0) / rated.length;
  });
  const overallMean = poolMeans.reduce((s, m) => s + m, 0) / poolMeans.length;
  const skillVariance =
    poolMeans.reduce((s, m) => s + (m - overallMean) ** 2, 0) / poolMeans.length;

  const totalSameClubPairs = sameClubPairsPerPool.reduce((s, p) => s + p.count, 0);

  return {
    totalCost: computeCost(assignments, fighters, poolCount, settings),
    sameClubPairsPerPool,
    skillVariance,
    schoolSeparationSatisfied: totalSameClubPairs === 0,
    skillBalanceSatisfied: skillVariance < 1.0, // threshold: variance < 1 rating point²
  };
}
