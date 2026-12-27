/**
 * packages/rules/src/scheduling/draw-pools.ts
 *
 * The Pools of Generate Pools: a snake by rating, then every swap of two Fighters that still helps.
 *
 * In this order (operator, 2026-12-25: clubs first, then the levels):
 *   1. as few pairs of one club in a Pool as any draw can hold;
 *   2. the rated Fighters spread evenly: the ratings say nothing of the others, so five known
 *      Fighters in one Pool and none in the next are no equal Pools, whatever their averages;
 *   3. the Pools' average ratings as close as swaps can bring them.
 * It used to be a sum of the first and the last, in which two club-mates weighed as a gap of 20
 * rating points between two Pools, tried on 50 random swaps: 286 draws in 300 kept club-mates
 * together for nothing.
 *
 * The seed says in which order the swaps are tried, so another seed gives another draw as good.
 * Pure: the same field and seed draw the same Pools.
 */
import type { PoolAssignmentSettings } from './local-search';
import { meanOf, poolMean } from './pool-strength';
import { shuffledWith } from './shuffled-with';
import { snakeSeed, type Fighter, type PoolAssignment } from './snake-seeding';

/**
 * Two averages within a point of each other are equal, and a swap that brings the Pools closer by
 * less than 1 % is not made. So the swaps for the third goal are counted: each cuts the spread by
 * 1 % at least, down to one point.
 */
const EQUAL = 1;
const worthIt = (then: number, now: number): boolean => now > EQUAL && then < now * 0.99;

/** What one Pool holds, as far as a swap is judged by it. */
interface PoolState {
  /** How many Fighters of each club. */
  clubs: Map<string, number>;
  /** The sum of its ratings, and how many of its Fighters have one. */
  sum: number;
  rated: number;
}

/**
 * It ends on the fewest club pairs there can be, not on a dead end: while a club has two Fighters
 * more in one Pool than in another, that other Pool, as long or one shorter, holds somebody whose
 * club is no worse served in the first, and swapping the two parts a pair. A club spread within one
 * is spread as well as it can be. Every swap lowers the first of the three that it changes, the first
 * two by whole numbers and the third by its share (`worthIt`), so it does end, and soon.
 */
export function drawPools(
  fighters: Fighter[],
  poolCount: number,
  settings: PoolAssignmentSettings,
  seed: number,
): PoolAssignment[] {
  const byId = new Map(fighters.map((f) => [f.entrantId, f]));
  const slots = snakeSeed(fighters, poolCount).map((slot) => ({
    poolIndex: slot.poolIndex,
    fighter: byId.get(slot.entrantId)!,
  }));
  const pools = Array.from({ length: poolCount }, () => emptyPool());
  for (const { poolIndex, fighter } of slots) move(pools[poolIndex]!, fighter, 1);
  const field = meanOf(fighters.flatMap((f) => (f.skillRating === null ? [] : [f.skillRating])));
  const levels = levelsOf(pools, field);

  /** Swap the Fighters of two slots if it helps. */
  const tried = (a: (typeof slots)[number], b: (typeof slots)[number]): boolean => {
    if (a.poolIndex === b.poolIndex) return false;
    const [from, to] = [pools[a.poolIndex]!, pools[b.poolIndex]!];
    const helps = judge(from, to, a.fighter, b.fighter, settings);
    if (helps === 'no') return false;
    const now = levels.spread();
    levels.swap(from, to, a.fighter, b.fighter);
    if (helps === 'if-closer' && !worthIt(levels.spread(), now)) {
      levels.swap(from, to, b.fighter, a.fighter);
      return false;
    }
    [a.fighter, b.fighter] = [b.fighter, a.fighter];
    return true;
  };

  const inTurn = shuffledWith(slots, seed);
  for (let helped = true; helped;) {
    helped = false;
    for (let i = 0; i < inTurn.length; i += 1) {
      for (let j = i + 1; j < inTurn.length; j += 1) {
        if (tried(inTurn[i]!, inTurn[j]!)) helped = true;
      }
    }
  }
  return slots.map(({ poolIndex, fighter }) => ({ poolIndex, entrantId: fighter.entrantId }));
}

/** Whether a swap helps by the clubs, then by the rated Fighters; else it does if the levels come closer. */
function judge(
  from: PoolState,
  to: PoolState,
  a: Fighter,
  b: Fighter,
  { enforceSchoolSeparation, enforceSkillBalance }: PoolAssignmentSettings,
): 'yes' | 'no' | 'if-closer' {
  const pairs = enforceSchoolSeparation ? pairsAdded(from, to, a, b) : 0;
  if (pairs !== 0) return pairs < 0 ? 'yes' : 'no';
  if (!enforceSkillBalance) return 'no';
  const uneven = unevenness(from, to, a, b);
  if (uneven !== 0) return uneven < 0 ? 'yes' : 'no';
  return 'if-closer';
}

/** How far apart the Pools' averages are, kept in two running sums: a swap is judged at once in any field. */
function levelsOf(pools: readonly PoolState[], field: number) {
  const offsetOf = (pool: PoolState) => poolMean(pool.sum, pool.rated, field) - field;
  let sum = pools.reduce((total, pool) => total + offsetOf(pool), 0);
  let squares = pools.reduce((total, pool) => total + offsetOf(pool) ** 2, 0);
  const count = (pool: PoolState, by: 1 | -1) => {
    sum += by * offsetOf(pool);
    squares += by * offsetOf(pool) ** 2;
  };
  return {
    spread: () => squares / pools.length - (sum / pools.length) ** 2,
    swap: (from: PoolState, to: PoolState, a: Fighter, b: Fighter) => {
      for (const pool of [from, to]) count(pool, -1);
      exchange(from, to, a, b);
      for (const pool of [from, to]) count(pool, 1);
    },
  };
}

const emptyPool = (): PoolState => ({ clubs: new Map(), sum: 0, rated: 0 });

/** The club pairs that sending `a` to `to` and `b` to `from` adds; negative when it parts some. */
function pairsAdded(from: PoolState, to: PoolState, a: Fighter, b: Fighter): number {
  if (a.clubId === b.clubId) return 0;
  const count = (pool: PoolState, club: string) => pool.clubs.get(club) ?? 0;
  // Who leaves had her club-mates beside her; where she comes she finds those of that Pool.
  const moved = (club: string | null, left: PoolState, joined: PoolState) =>
    club === null ? 0 : count(joined, club) - (count(left, club) - 1);
  return moved(a.clubId, from, to) + moved(b.clubId, to, from);
}

/** Above zero when the same swap spreads the rated Fighters less evenly, under it when more so. */
function unevenness(from: PoolState, to: PoolState, a: Fighter, b: Fighter): number {
  const sent = Number(a.skillRating !== null) - Number(b.skillRating !== null);
  return sent * (to.rated - from.rated + sent);
}

/** `a` leaves the first Pool for the second, and `b` the second for the first. */
function exchange(from: PoolState, to: PoolState, a: Fighter, b: Fighter): void {
  move(from, a, -1);
  move(to, a, 1);
  move(to, b, -1);
  move(from, b, 1);
}

/** A Fighter comes into a Pool (1) or leaves it (-1). */
function move(pool: PoolState, { clubId, skillRating }: Fighter, by: 1 | -1): void {
  if (clubId !== null) pool.clubs.set(clubId, (pool.clubs.get(clubId) ?? 0) + by);
  if (skillRating === null) return;
  pool.sum += by * skillRating;
  pool.rated += by;
}
