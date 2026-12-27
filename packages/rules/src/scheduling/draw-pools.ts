/**
 * packages/rules/src/scheduling/draw-pools.ts
 *
 * The Pools of Generate Pools: a snake by rating, then every swap of two Fighters that still helps.
 *
 * In this order (operator, 2026-12-25: clubs first, then the levels):
 *   1. as few pairs of one club in a Pool as any draw can hold;
 *   2. as few pairs of one level. The snake's rows are the levels: in four Pools the four strongest
 *      are the first, and each goes to a Pool of its own. The Fighters with no rating come last in
 *      the snake, so they are spread as evenly;
 *   3. the Pools' average ratings as close as swaps inside a level can bring them.
 * It used to be a sum of the first and the last, in which two club-mates weighed as a gap of 20
 * rating points between two Pools, tried on 50 random swaps: 286 draws in 300 kept club-mates
 * together for nothing.
 *
 * The seed says in which order the swaps are tried, so another seed gives another draw as good.
 * Pure: the same field and seed draw the same Pools.
 */
import type { PoolAssignmentSettings } from './local-search';
import { poolMean } from './pool-strength';
import { shuffledWith } from './shuffled-with';
import { snakeSeed, sortBySkill, type Fighter, type PoolAssignment } from './snake-seeding';

/** A Fighter with her level: her row in the snake. */
interface Entrant {
  id: string;
  club: string | null;
  level: number;
  /** Whole points: their sums are exact, however many swaps are tried and undone. */
  rating: number | null;
}

/** What one Pool holds, as far as a swap is judged by it. */
interface PoolState {
  clubs: Map<string, number>;
  levels: Map<number, number>;
  /** The sum of its ratings, and how many of its Fighters have one. */
  sum: number;
  rated: number;
}

interface Slot {
  poolIndex: number;
  entrant: Entrant;
}

/**
 * Two averages within a point of each other are equal, and a swap that brings the Pools closer by
 * less than 1 % is not made. So the swaps for the third goal are counted: each cuts the spread by
 * 1 % at least, down to one point.
 */
const EQUAL = 1;
const worthIt = (then: number, now: number): boolean => now > EQUAL && then < now * 0.99;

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
  const slots = snakeSlots(fighters, poolCount);
  const pools = Array.from({ length: poolCount }, () => emptyPool());
  for (const { poolIndex, entrant } of slots) move(pools[poolIndex]!, entrant, 1);
  const averages = averagesOf(pools);

  /** Swap the Fighters of two slots if it helps. */
  const tried = (a: Slot, b: Slot): boolean => {
    if (a.poolIndex === b.poolIndex) return false;
    const [from, to] = [pools[a.poolIndex]!, pools[b.poolIndex]!];
    const helps = judge(from, to, a.entrant, b.entrant, settings);
    if (helps === 'no') return false;
    const before = averages.swap(from, to, a.entrant, b.entrant);
    if (helps === 'if-closer' && !worthIt(averages.spread(), before.spread)) {
      before.back();
      return false;
    }
    [a.entrant, b.entrant] = [b.entrant, a.entrant];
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
  return slots.map(({ poolIndex, entrant }) => ({ poolIndex, entrantId: entrant.id }));
}

function snakeSlots(fighters: Fighter[], poolCount: number): Slot[] {
  const entrants = new Map(
    sortBySkill(fighters).map(({ entrantId: id, clubId: club, skillRating }, rank) => {
      const rating = skillRating === null ? null : Math.round(skillRating);
      return [id, { id, club, level: Math.floor(rank / poolCount), rating }];
    }),
  );
  return snakeSeed(fighters, poolCount).map(({ poolIndex, entrantId }) => ({
    poolIndex,
    entrant: entrants.get(entrantId)!,
  }));
}

/** Whether a swap helps by the clubs, then by the levels; else it does if the averages come closer. */
function judge(
  from: PoolState,
  to: PoolState,
  a: Entrant,
  b: Entrant,
  { enforceSchoolSeparation, enforceSkillBalance }: PoolAssignmentSettings,
): 'yes' | 'no' | 'if-closer' {
  const clubs = enforceSchoolSeparation ? pairsAdded(from.clubs, to.clubs, a.club, b.club) : 0;
  if (clubs !== 0) return clubs < 0 ? 'yes' : 'no';
  if (!enforceSkillBalance) return 'no';
  const levels = pairsAdded(from.levels, to.levels, a.level, b.level);
  if (levels !== 0) return levels < 0 ? 'yes' : 'no';
  return 'if-closer';
}

/**
 * The pairs of one club, or of one level, that sending `a` to the second Pool and `b` to the first
 * adds; negative when it parts some. Null is no club: it pairs with nobody.
 */
function pairsAdded<Key>(
  from: ReadonlyMap<Key, number>,
  to: ReadonlyMap<Key, number>,
  a: Key | null,
  b: Key | null,
): number {
  if (a === b) return 0;
  // Who leaves had her like beside her; where she comes she finds those of that Pool.
  const moved = (
    key: Key | null,
    left: ReadonlyMap<Key, number>,
    joined: ReadonlyMap<Key, number>,
  ) => (key === null ? 0 : (joined.get(key) ?? 0) - ((left.get(key) ?? 0) - 1));
  return moved(a, from, to) + moved(b, to, from);
}

/** How far apart the Pools' averages are, kept in two running sums: a swap is judged at once in any field. */
function averagesOf(pools: readonly PoolState[]) {
  const total = (value: (pool: PoolState) => number) =>
    pools.reduce((sum, pool) => sum + value(pool), 0);
  const field =
    total((pool) => pool.sum) /
    Math.max(
      1,
      total((pool) => pool.rated),
    );
  const offsetOf = (pool: PoolState) => poolMean(pool.sum, pool.rated, field) - field;
  let sum = total(offsetOf);
  let squares = total((pool) => offsetOf(pool) ** 2);
  const spread = () => squares / pools.length - (sum / pools.length) ** 2;
  const count = (pool: PoolState, by: 1 | -1) => {
    sum += by * offsetOf(pool);
    squares += by * offsetOf(pool) ** 2;
  };
  return {
    spread,
    /** Swaps two Fighters. `back` puts the sums back as they were, to the last digit: nothing drifts. */
    swap: (from: PoolState, to: PoolState, a: Entrant, b: Entrant) => {
      const held = { sum, squares };
      const before = spread();
      for (const pool of [from, to]) count(pool, -1);
      exchange(from, to, a, b);
      for (const pool of [from, to]) count(pool, 1);
      const back = () => {
        exchange(from, to, b, a);
        ({ sum, squares } = held);
      };
      return { spread: before, back };
    },
  };
}

const emptyPool = (): PoolState => ({ clubs: new Map(), levels: new Map(), sum: 0, rated: 0 });

/** `a` leaves the first Pool for the second, and `b` the second for the first. */
function exchange(from: PoolState, to: PoolState, a: Entrant, b: Entrant): void {
  move(from, a, -1);
  move(to, a, 1);
  move(to, b, -1);
  move(from, b, 1);
}

/** A Fighter comes into a Pool (1) or leaves it (-1). */
function move(pool: PoolState, { club, level, rating }: Entrant, by: 1 | -1): void {
  if (club !== null) pool.clubs.set(club, (pool.clubs.get(club) ?? 0) + by);
  pool.levels.set(level, (pool.levels.get(level) ?? 0) + by);
  if (rating === null) return;
  pool.sum += by * rating;
  pool.rated += by;
}
