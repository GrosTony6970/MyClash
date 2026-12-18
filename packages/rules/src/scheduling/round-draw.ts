/**
 * The Pools of a new pool round (S2 part 2; spec "Preparing and drawing", decisions 11, 28, 33):
 * who goes on, best first, into Pools of the sizes given. Balanced spreads the ranking over the
 * Pools, the best apart; by strength fills Pool by Pool from the top, so the last and weakest Pool
 * is the short one. At random (rulings 1428, 1429) deals the field as balanced deals a ranking,
 * in an order that is the ids' shuffled by the seed, never the ranking's: a corrected rank moves
 * nobody, and "Draw again" with the stored seed keeps the shuffle (ruling 1436). All three then
 * swap Fighters to part clubs and pairs that already met
 * (`localSearch` with the round's costs): never a refusal, and the repeated bouts left are
 * counted. Pure and seeded: the same input draws the same Pools.
 */
import {
  computeCost,
  localSearch,
  type PoolAssignmentSettings,
  type RoundCosts,
} from './local-search';
import { pairKey } from './pair-key';
import { shuffledWith } from './shuffled-with';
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
  how: 'balanced' | 'by-strength' | 'random';
  /** Each pair that met, as `pairKey(a, b)`; null: not kept apart. */
  met: ReadonlySet<string> | null;
  keepClubsApart: boolean;
  seed: number;
  /** At random, a draw again: the ids drawn before with this seed, so those who stay keep a slot. */
  previous?: readonly string[];
}

export interface RoundDraw {
  /** Per Pool, its Fighters best first. */
  pools: string[][];
  repeatedBouts: number;
}

/** Where each entrant starts, by her place in `entrants`: her Pool and her row. */
function startSlots(
  sizes: readonly number[],
  how: 'balanced' | 'by-strength',
): PoolAssignmentSlot[] {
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

/** Where the search left each Fighter (her Pool and row), and the cost it weighed them by. */
export interface RoundSearch {
  slots: PoolAssignment[];
  fighters: Fighter[];
  poolCount: number;
  settings: PoolAssignmentSettings;
  costs: RoundCosts;
}

export function drawRound(input: RoundDrawInput): RoundDraw {
  const { slots: drawn, costs } = searchRound(input);
  const rank = new Map(input.entrants.map((entrant, i) => [entrant.entrantId, i]));
  const pools = input.sizes.map((_, pool) =>
    drawn
      .filter((slot) => slot.poolIndex === pool)
      .map((slot) => slot.entrantId)
      .sort((a, b) => rank.get(a)! - rank.get(b)!),
  );
  const met = costs.metPairs;
  return { pools, repeatedBouts: met ? pools.reduce((n, pool) => n + metIn(pool, met), 0) : 0 };
}

/**
 * The draw's search: `localSearch` from the start slots, then `settle`. Exported so a test can read
 * the rows a draw weighs, which its Pools do not show.
 */
export function searchRound(input: RoundDrawInput): RoundSearch {
  const searched = randomSearch(input);
  return { ...searched, slots: settle(searched) };
}

/**
 * Every swap of two Fighters of two Pools that still lowers the cost, taken until none does. The
 * random search tries pairs by chance: with 40 Fighters its tries can end before a cheaper swap,
 * a pair that met kept together when parting them costs less than it saves. Each swap taken lowers
 * the cost, so this ends. It uses no chance: the same input still draws the same Pools.
 */
function settle(search: RoundSearch): PoolAssignment[] {
  const cost = (slots: PoolAssignment[]) =>
    computeCost(slots, search.fighters, search.poolCount, search.settings, search.costs);
  let slots = search.slots;
  let now = cost(slots);
  for (let lowered = true; lowered;) {
    lowered = false;
    for (let i = 0; i < slots.length; i++) {
      for (let j = i + 1; j < slots.length; j++) {
        if (slots[i]!.poolIndex === slots[j]!.poolIndex) continue;
        const swapped = [...slots];
        swapped[i] = { ...slots[j]!, entrantId: slots[i]!.entrantId };
        swapped[j] = { ...slots[i]!, entrantId: slots[j]!.entrantId };
        const then = cost(swapped);
        if (then < now) [slots, now, lowered] = [swapped, then, true];
      }
    }
  }
  return slots;
}

const byId = <T extends { entrantId: string }>(entrants: readonly T[]): T[] =>
  [...entrants].sort((a, b) => a.entrantId.localeCompare(b.entrantId));

/**
 * The order the start slots take the field in: the ranking's, or at random the ids' shuffled. A
 * draw again at random with the field drawn before (`previous`, same seed) rebuilds that first
 * shuffle and puts each newcomer in the slot of one who left, in the new shuffle's order: those who
 * stayed keep their slot (ruling 1436).
 */
function dealOrder(input: RoundDrawInput): RoundDrawInput['entrants'] {
  if (input.how !== 'random') return input.entrants;
  const fresh = shuffledWith(byId(input.entrants), input.seed);
  if (!input.previous) return fresh;
  // The first draw's order, rebuilt as `fresh` was then: the same sort, the same seed.
  const before = shuffledWith(
    byId(input.previous.map((entrantId) => ({ entrantId }))),
    input.seed,
  ).map((entrant) => entrant.entrantId);
  const now = new Map(input.entrants.map((entrant) => [entrant.entrantId, entrant]));
  const held = new Set(before);
  const newcomers = fresh.filter((entrant) => !held.has(entrant.entrantId));
  const kept = before.flatMap((id) => {
    const stayed = now.get(id);
    if (stayed) return [stayed];
    const newcomer = newcomers.shift();
    return newcomer ? [newcomer] : [];
  });
  return [...kept, ...newcomers];
}

function randomSearch(input: RoundDrawInput): RoundSearch {
  const { sizes } = input;
  const entrants = dealOrder(input);
  const slots = startSlots(sizes, input.how === 'by-strength' ? 'by-strength' : 'balanced');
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
  const costs: RoundCosts = { metPairs: input.met ?? undefined };
  const poolCount = sizes.length;
  const drawn = localSearch(start, fighters, poolCount, settings, iterations, input.seed, costs);
  return { slots: drawn, fighters, poolCount, settings, costs };
}

/** The pairs of one Pool that met before. */
function metIn(pool: readonly string[], met: ReadonlySet<string>): number {
  let count = 0;
  for (let i = 0; i < pool.length; i++) {
    for (let j = i + 1; j < pool.length; j++) if (met.has(pairKey(pool[i]!, pool[j]!))) count += 1;
  }
  return count;
}
