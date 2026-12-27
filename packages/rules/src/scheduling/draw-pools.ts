/**
 * packages/rules/src/scheduling/draw-pools.ts
 *
 * The Pools of Generate Pools (operator, 2026-12-25: clubs first, then the levels):
 *   1. the fewest pairs of one club in a Pool that a draw can hold;
 *   2. one Fighter of each level in a Pool. The levels are the rows of the snake by rating: in four
 *      Pools the four strongest are the first, and each goes to a Pool of its own. The Fighters with
 *      no rating come last in the snake, so they are spread as evenly;
 *   3. then the Pools' average ratings closer, by exchanges that keep the first two.
 * It used to be a weighted sum of clubs and averages, tried on 50 random swaps: 286 draws in 300 kept
 * club-mates together for nothing.
 *
 * The first two never fight each other. A Fighter is a link between her club and her level, a Pool is
 * a colour, and no two links that meet may have one colour. Such a graph takes as many colours as its
 * busiest end has links (König, 1916), and no end has more links than there are Pools: a level is one
 * row of the snake, and a club larger than that counts as several, each spread over all the Pools.
 * `place` is the usual proof, run: when no Pool is free at both ends, two Pools change places along
 * the chain that starts there.
 *
 * The seed says in which order the Fighters are placed and the Pools compared, so another seed may give
 * another draw, as good. Pure: the same field and seed draw the same Pools.
 */
import type { PoolAssignmentSettings } from './local-search';
import { poolMean } from './pool-strength';
import { shuffledWith } from './shuffled-with';
import { snakeSeed, sortBySkill, type Fighter, type PoolAssignment } from './snake-seeding';

/** A club (or a part of a large one) or a level: its Fighter in each Pool. */
type End = Array<Entrant | undefined>;

interface Entrant {
  id: string;
  /** Whole points, so their sums are exact. */
  rating: number | null;
  poolIndex: number;
  club: End;
  level: End;
}

export function drawPools(
  fighters: Fighter[],
  poolCount: number,
  settings: PoolAssignmentSettings,
  seed: number,
): PoolAssignment[] {
  const { entrants, levels } = entrantsOf(fighters, poolCount, settings.enforceSchoolSeparation);
  const lastRow = levels.at(-1) ?? [];
  const larger = new Set(entrants.filter((e) => e.level === lastRow).map((e) => e.poolIndex));
  for (const entrant of shuffledWith(entrants, seed)) place(entrant, poolCount);
  keepLarger(larger, lastRow, levels);
  if (settings.enforceSkillBalance) bringCloser(levels, poolCount, seed);
  return entrants.map((e) => ({ poolIndex: e.poolIndex, entrantId: e.id }));
}

/** The field in the snake's order, each Fighter in the snake's Pool, with her two ends still empty. */
function entrantsOf(fighters: Fighter[], poolCount: number, byClub: boolean) {
  const clubSize = new Map<string, number>();
  const clubs = new Map<string, End>();
  const clubOf = (clubId: string | null): End => {
    if (!byClub || clubId === null) return [];
    const before = clubSize.get(clubId) ?? 0;
    clubSize.set(clubId, before + 1);
    // Full: the next Fighter starts another part of the club.
    if (before % poolCount === 0) clubs.set(clubId, []);
    return clubs.get(clubId)!;
  };
  const levels: End[] = [];
  const snakePool = new Map(snakeSeed(fighters, poolCount).map((s) => [s.entrantId, s.poolIndex]));
  const entrants = sortBySkill(fighters).map((fighter, rank): Entrant => {
    if (rank % poolCount === 0) levels.push([]);
    return {
      id: fighter.entrantId,
      rating: fighter.skillRating === null ? null : Math.round(fighter.skillRating),
      poolIndex: snakePool.get(fighter.entrantId)!,
      club: clubOf(fighter.clubId),
      level: levels.at(-1)!,
    };
  });
  return { entrants, levels };
}

/** Seat a Fighter: in the snake's Pool, else in any Pool free at both her ends, else in one made free. */
function place(entrant: Entrant, poolCount: number): void {
  const { club, level } = entrant;
  const free = (end: End) => (pool: number) => end[pool] === undefined;
  const pools = [entrant.poolIndex, ...Array.from({ length: poolCount }, (_, pool) => pool)];
  const both = pools.find((pool) => free(club)(pool) && free(level)(pool));
  if (both !== undefined) return seat(entrant, both);
  const atClub = pools.find(free(club))!;
  const atLevel = pools.find(free(level))!;
  // From the level along the two Pools in turn. It never comes to the club: it would come by
  // `atClub`, which is free there.
  const chain: Entrant[] = [];
  let end = level;
  for (let next = end[atClub]; next; next = end[chain.length % 2 ? atLevel : atClub]) {
    chain.push(next);
    end = next.level === end ? next.club : next.level;
  }
  changePlaces(chain, atClub, atLevel);
  seat(entrant, atClub);
}

function seat(entrant: Entrant, pool: number): void {
  entrant.poolIndex = pool;
  entrant.club[pool] = entrant;
  entrant.level[pool] = entrant;
}

/** These Fighters of two Pools change Pool. */
function changePlaces(group: readonly Entrant[], one: number, other: number): void {
  for (const { club, level, poolIndex } of group) {
    club[poolIndex] = undefined;
    level[poolIndex] = undefined;
  }
  for (const entrant of group) seat(entrant, entrant.poolIndex === one ? other : one);
}

const fightersOf = (levels: readonly End[], pool: number): Entrant[] =>
  levels.flatMap((level) => level[pool] ?? []);

/** The Pools with one Fighter more stay the snake's: two whole Pools change names where they do not. */
function keepLarger(larger: ReadonlySet<number>, lastRow: End, levels: readonly End[]): void {
  const empty = [...larger].filter((pool) => lastRow[pool] === undefined);
  const extra = lastRow.flatMap((e) => (e && !larger.has(e.poolIndex) ? [e.poolIndex] : []));
  empty.forEach((pool, i) => {
    const both = [...fightersOf(levels, pool), ...fightersOf(levels, extra[i]!)];
    changePlaces(both, pool, extra[i]!);
  });
}

/**
 * The averages closer. Between two Pools, the Fighters who can only change places together are a chain
 * of club and level (`chainsOf`): each chain can, and the first two rules still hold. It does when the
 * two Pools together come closer to the field's average, by 1 % at least, unless they are within a
 * point of it already. So each exchange takes a share off a sum that never grows, and it ends.
 */
function bringCloser(levels: readonly End[], poolCount: number, seed: number): void {
  const pools = Array.from({ length: poolCount }, (_, pool) => ratingsOf(fightersOf(levels, pool)));
  const total = pools.reduce(added, { sum: 0, rated: 0 });
  const field = poolMean(total.sum, total.rated, 0);
  const far = ({ sum, rated }: Ratings) => (poolMean(sum, rated, field) - field) ** 2;
  const order = shuffledWith([...pools.keys()], seed);
  const compare = (one: number, other: number): boolean => {
    let helped = false;
    if (far(pools[one]!) + far(pools[other]!) <= 1) return false;
    for (const [mine, theirs] of chainsOf(levels, one, other)) {
      const [leaves, comes] = [ratingsOf(mine), ratingsOf(theirs)];
      const then = [
        added(without(pools[one]!, leaves), comes),
        added(without(pools[other]!, comes), leaves),
      ] as const;
      const now = far(pools[one]!) + far(pools[other]!);
      if (now <= 1 || far(then[0]) + far(then[1]) >= now * 0.99) continue;
      changePlaces([...mine, ...theirs], one, other);
      [pools[one], pools[other]] = then;
      helped = true;
    }
    return helped;
  };
  for (let helped = true; helped;) {
    helped = false;
    order.forEach((one, i) => {
      for (const other of order.slice(i + 1)) if (compare(one, other)) helped = true;
    });
  }
}

/**
 * The chains between two Pools: a Fighter, the one of the other Pool at her club and at her level,
 * and so on. Only those with as many Fighters of each Pool: the others would change the Pools' sizes.
 */
function chainsOf(levels: readonly End[], one: number, other: number): [Entrant[], Entrant[]][] {
  const seen = new Set<Entrant>();
  const chains: [Entrant[], Entrant[]][] = [];
  for (const start of fightersOf(levels, one)) {
    if (seen.has(start)) continue;
    const chain = [start];
    seen.add(start);
    for (const { club, level, poolIndex } of chain) {
      const across = poolIndex === one ? other : one;
      for (const next of [club[across], level[across]]) {
        if (!next || seen.has(next)) continue;
        seen.add(next);
        chain.push(next);
      }
    }
    const mine = chain.filter((e) => e.poolIndex === one);
    if (mine.length * 2 === chain.length) {
      chains.push([mine, chain.filter((e) => e.poolIndex === other)]);
    }
  }
  return chains;
}

/** The sum of some ratings, and how many there are. */
interface Ratings {
  sum: number;
  rated: number;
}

const added = (a: Ratings, b: Ratings): Ratings => ({
  sum: a.sum + b.sum,
  rated: a.rated + b.rated,
});
const without = (a: Ratings, b: Ratings): Ratings => ({
  sum: a.sum - b.sum,
  rated: a.rated - b.rated,
});
const ratingsOf = (group: readonly Entrant[]): Ratings =>
  group.reduce(
    (all, { rating }) => (rating === null ? all : added(all, { sum: rating, rated: 1 })),
    { sum: 0, rated: 0 },
  );
