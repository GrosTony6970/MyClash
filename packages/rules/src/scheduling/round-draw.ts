/**
 * The Pools of a new pool round (S2 part 2; spec "Preparing and drawing", decisions 11, 28, 33):
 * who goes on, best first, into Pools of the sizes given. Balanced spreads the ranking over the
 * Pools, the best apart; by strength fills Pool by Pool from the top, so the last and weakest Pool
 * is the short one. Both then swap Fighters to part clubs and pairs that already met
 * (`localSearch` with the round's costs): never a refusal, and the repeated bouts left are
 * counted. Pure and seeded: the same input draws the same Pools.
 */
import { localSearch, type PoolAssignmentSettings } from './local-search';
import { pairKey } from './pair-key';
import type { Fighter, PoolAssignment } from './snake-seeding';

/** `count` Fighters in `pools` Pools: sizes one apart at most, the last Pools the short ones. */
export function roundPoolSizes(count: number, pools: number): number[] {
  const base = Math.floor(count / pools);
  const extra = count % pools;
  return Array.from({ length: pools }, (_, i) => base + (i < extra ? 1 : 0));
}

export interface RoundDrawInput {
  /** Who goes on, best first. */
  entrants: ReadonlyArray<{ entrantId: string; clubId: string | null }>;
  sizes: readonly number[];
  how: 'balanced' | 'by-strength';
  /** Each pair that met, as `pairKey(a, b)`; null: not kept apart. */
  met: ReadonlySet<string> | null;
  keepClubsApart: boolean;
  seed: number;
}

export interface RoundDraw {
  /** Per Pool, its Fighters best first. */
  pools: string[][];
  repeatedBouts: number;
}

/** Where each entrant starts, by her place in `entrants`: her Pool and her row. */
function startSlots(sizes: readonly number[], how: RoundDrawInput['how']): PoolAssignmentSlot[] {
  if (how === 'by-strength') {
    return sizes.flatMap((size, pool) => Array.from({ length: size }, () => ({ pool, row: pool })));
  }
  // Balanced, row by row: each full row snakes over the Pools; the last, short row goes to the
  // first Pools, which are the long ones.
  const full = Math.min(...sizes);
  const slots: PoolAssignmentSlot[] = [];
  for (let row = 0; row < full; row++) {
    const order = sizes.map((_, pool) => pool);
    for (const pool of row % 2 === 0 ? order : order.reverse()) slots.push({ pool, row });
  }
  sizes.forEach((size, pool) => {
    if (size > full) slots.push({ pool, row: full });
  });
  return slots;
}

interface PoolAssignmentSlot {
  pool: number;
  row: number;
}

export function drawRound(input: RoundDrawInput): RoundDraw {
  const { entrants, sizes } = input;
  const slots = startSlots(sizes, input.how);
  const fighters: Fighter[] = entrants.map((entrant, i) => ({
    entrantId: entrant.entrantId,
    clubId: entrant.clubId,
    skillRating: null,
    seed: i + 1,
    homeRow: slots[i]!.row,
  }));
  const start: PoolAssignment[] = entrants.map((entrant, i) => ({
    poolIndex: slots[i]!.pool,
    entrantId: entrant.entrantId,
    row: slots[i]!.row,
  }));
  const settings: PoolAssignmentSettings = {
    enforceSchoolSeparation: input.keepClubsApart,
    schoolSeparationStrictness: 'soft',
    enforceSkillBalance: false,
  };
  const iterations = Math.max(2000, 40 * entrants.length);
  const met = input.met ?? undefined;
  const drawn = localSearch(start, fighters, sizes.length, settings, iterations, input.seed, {
    metPairs: met,
  });
  const rank = new Map(entrants.map((entrant, i) => [entrant.entrantId, i]));
  const pools = sizes.map((_, pool) =>
    drawn
      .filter((slot) => slot.poolIndex === pool)
      .map((slot) => slot.entrantId)
      .sort((a, b) => rank.get(a)! - rank.get(b)!),
  );
  return { pools, repeatedBouts: met ? pools.reduce((n, pool) => n + metIn(pool, met), 0) : 0 };
}

/** The pairs of one Pool that met before. */
function metIn(pool: readonly string[], met: ReadonlySet<string>): number {
  let count = 0;
  for (let i = 0; i < pool.length; i++) {
    for (let j = i + 1; j < pool.length; j++) if (met.has(pairKey(pool[i]!, pool[j]!))) count += 1;
  }
  return count;
}
