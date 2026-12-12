import { describe, expect, it } from 'vitest';
import { singleElimBracket } from '../scheduling/single-elim';
import {
  buildCrossPoolSnakeRanking,
  placePoolQualifiers,
  seedLayoutOf,
  type PoolRanking,
  type SeedLayout,
} from './bracket-r1-seeding';

// The placement of ruling 1392 over a grid of Pools and brackets, checked
// against this file's own scorer and searches (not the module's). Rulings 1392,
// 1396 and 1399 read literally: the seeds go place by place, and inside each
// place the order with the lowest score over every order. A score is
// (first-round Pool-mate pairs, Pool seconds in their winner's half, direct
// seeds' play-in opponents of their own Pool), in that order.
//
// Each case: ranks dense, the seated placed once, place by place, no swap
// inside a place lowers the score, the module's search exhaustive, and the
// score equal to the best — (0, 0, 0) is the best by itself; above it, against
// a brute force over every order inside each place wherever those orders are
// at most `BRUTE_MOST` (so the module's "a seed that touches no term takes the
// first left" is checked too), else against this file's own exact search. A
// case that misses joins `missed`, which must stay empty.
//
// Measured at slice 10 task S6: one swap at a time missed 20 regular cases at
// most 8 seats; two swaps together cleared them but not uneven shapes ([1, 2, 3]
// in 6 needs a three-way move; [1, 4, 6] in 10 kept an avoidable pair; [5, 4, 6]
// in 15 kept a half). The module now searches exactly above (0, 0, 0).

interface Who {
  pool: number;
  place: number;
}

interface Bracket {
  name: string;
  seats: number;
  layout: SeedLayout;
}

function poolsOf(sizes: number[]): PoolRanking[] {
  return sizes.map((size, k) => ({
    poolId: `P${k + 1}`,
    rows: Array.from({ length: size }, (_, i) => ({
      rank: i + 1,
      entrantId: `P${k + 1}-${i + 1}`,
    })),
  }));
}

/** 2-8 Pools: all equal (2-6), one larger first or last, one twice another. */
function regularShapes(count: number): number[][] {
  const shapes: number[][] = [];
  const of = (size: number) => Array.from({ length: count }, () => size);
  for (let size = 2; size <= 6; size++) shapes.push(of(size));
  for (let size = 2; size <= 5; size++) {
    shapes.push([size + 1, ...of(size).slice(1)]);
    shapes.push([...of(size).slice(1), size + 1]);
  }
  for (let size = 2; size <= 3; size++) shapes.push([size * 2, ...of(size).slice(1)]);
  return shapes;
}

/** Every list of `count` Pool sizes, each 1-6, in every order. */
function unevenShapes(count: number): number[][] {
  if (count === 0) return [[]];
  return unevenShapes(count - 1).flatMap((rest) => [1, 2, 3, 4, 5, 6].map((s) => [s, ...rest]));
}

/** A fixed pseudo-random generator (mulberry32), so the set never changes. */
function randomOf(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function layoutOf(slots: ReturnType<typeof singleElimBracket>['slots']): SeedLayout {
  return seedLayoutOf(
    slots.map((s) => ({
      round: s.round,
      position: s.position,
      sourceARef: s.homeSource,
      sourceBRef: s.awaySource,
    })),
  );
}

/** A bracket of `seats` at its own size, or (`legacy`) at the next power of two above it. */
function bracketOf(seats: number, legacy: boolean): Bracket {
  if (!legacy) return { name: `${seats}`, seats, layout: layoutOf(singleElimBracket(seats).slots) };
  let size = 2;
  while (size <= seats) size *= 2;
  const slots = singleElimBracket(seats, { bracketSize: size }).slots;
  return { name: `${seats} in ${size}`, seats, layout: layoutOf(slots) };
}

/** Every seat count from 4 to `most`, each at its own size and legacy. */
function brackets(most: number): Bracket[] {
  const out: Bracket[] = [];
  for (let seats = 4; seats <= most; seats++)
    out.push(bracketOf(seats, false), bracketOf(seats, true));
  return out;
}

/** A few hundred random cases: 2-8 Pools of 1-8, a bracket of 4-32 seats. */
function randomCases(): Array<{ sizes: number[]; bracket: Bracket }> {
  const random = randomOf(1392);
  const pick = (low: number, high: number) => low + Math.floor(random() * (high - low + 1));
  const cases: Array<{ sizes: number[]; bracket: Bracket }> = [];
  while (cases.length < 300) {
    const sizes = Array.from({ length: pick(2, 8) }, () => pick(1, 8));
    const total = sizes.reduce((a, b) => a + b, 0);
    if (total < 4) continue;
    cases.push({ sizes, bracket: bracketOf(pick(4, Math.min(32, total)), random() < 0.5) });
  }
  return cases;
}

/** Pool and place of each seated entrant, counted among the seated. */
function whoOf(pools: PoolRanking[], seated: Set<string>): Map<string, Who> {
  const who = new Map<string, Who>();
  pools.forEach((pool, k) => {
    const rows = pool.rows.filter((r) => seated.has(r.entrantId));
    rows.forEach((r, i) => who.set(r.entrantId, { pool: k, place: i + 1 }));
  });
  return who;
}

/** (Pool-mate pairs in round 1, seconds in their winner's half, play-in Pool-mates), as one number. */
function scoreOf(order: string[], who: Map<string, Who>, layout: SeedLayout): number {
  const winnerSeed = new Map<number, number>();
  order.forEach((id, i) => who.get(id)!.place === 1 && winnerSeed.set(who.get(id)!.pool, i + 1));
  let pairs = 0;
  let halves = 0;
  let playIns = 0;
  order.forEach((id, i) => {
    const seed = i + 1;
    const me = who.get(id)!;
    const opponent = layout.opponentOf.get(seed);
    const other = opponent === undefined ? undefined : order[opponent - 1];
    if (other !== undefined && opponent! > seed && who.get(other)!.pool === me.pool) pairs++;
    const half = layout.halfOf.get(seed);
    const winner = winnerSeed.get(me.pool);
    if (me.place === 2 && half !== undefined && half === layout.halfOf.get(winner!)) halves++;
    for (const feeder of layout.playInOf.get(seed) ?? []) {
      const rival = order[feeder - 1];
      if (rival !== undefined && who.get(rival)!.pool === me.pool) playIns++;
    }
  });
  return pairs * 1_000_000 + halves * 1000 + playIns;
}

/** Each seed's play-in rivals: a direct seed's two play-in seeds, and theirs the direct seed. */
function rivalsOf(layout: SeedLayout): Map<number, number[]> {
  const rivals = new Map<number, number[]>();
  const add = (a: number, b: number) => rivals.set(a, [...(rivals.get(a) ?? []), b]);
  for (const [seed, feeders] of layout.playInOf) {
    for (const feeder of feeders) {
      add(seed, feeder);
      add(feeder, seed);
    }
  }
  return rivals;
}

function permutations<T>(items: T[]): T[][] {
  if (items.length <= 1) return [items];
  return items.flatMap((item, i) =>
    permutations([...items.slice(0, i), ...items.slice(i + 1)]).map((rest) => [item, ...rest]),
  );
}

/** The places of an order seeded place by place: each its ids, in order. */
function placesOf(order: string[], who: Map<string, Who>): string[][] {
  const tiers: string[][] = [];
  for (const id of order) {
    const last = tiers.at(-1);
    if (last && who.get(last[0]!)!.place === who.get(id)!.place) last.push(id);
    else tiers.push([id]);
  }
  return tiers;
}

/** The brute force's ceiling: the orders inside each place, multiplied. */
const BRUTE_MOST = 100_000;

/** How many orders inside each place there are (the product of the places' factorials). */
function ordersInside(order: string[], who: Map<string, Who>): number {
  let count = 1;
  for (const tier of placesOf(order, who)) {
    for (let k = 2; k <= tier.length; k++) count *= k;
  }
  return count;
}

/** The lowest score over every order inside each place, the places kept. */
function bruteBest(order: string[], who: Map<string, Who>, layout: SeedLayout): number {
  const tiers = placesOf(order, who).map((tier) => permutations(tier));
  let best = Infinity;
  const walk = (k: number, prefix: string[]) => {
    if (k === tiers.length) {
      best = Math.min(best, scoreOf(prefix, who, layout));
      return;
    }
    for (const p of tiers[k]!) walk(k + 1, [...prefix, ...p]);
  };
  walk(0, []);
  return best;
}

/**
 * Whether some order inside each place scores below `target`: a depth-first search over the
 * seeds that can score (a first-round opponent, a half for places 1 and 2, or a play-in rival),
 * the seeds of the smallest places first; a pair, a half or a play-in Pool-mate is counted once
 * both its ends are given.
 */
function lowerExists(order: string[], who: Map<string, Who>, layout: SeedLayout, target: number) {
  const place = (id: string) => who.get(id)!.place;
  const pool = (id: string) => who.get(id)!.pool;
  const tierOf = new Map(placesOf(order, who).flatMap((tier) => tier.map((id) => [id, tier])));
  const rivals = rivalsOf(layout);
  const seedOf = new Map<string, number>();
  const at = new Map<number, string>();
  const scoring = order
    .map((id, i) => ({ seed: i + 1, tier: tierOf.get(id)! }))
    .filter(({ seed, tier }) => {
      const p = place(tier[0]!);
      const rival = rivals.has(seed);
      return layout.opponentOf.has(seed) || (p <= 2 && layout.halfOf.has(seed)) || rival;
    })
    .sort((a, b) => a.tier.length - b.tier.length || a.seed - b.seed);
  const cost = (seed: number, id: string) => {
    const opponent = at.get(layout.opponentOf.get(seed) ?? 0);
    const pair = opponent !== undefined && pool(opponent) === pool(id);
    const mate = [...seedOf.keys()].find((o) => pool(o) === pool(id) && place(o) + place(id) === 3);
    const half = layout.halfOf.get(seed);
    const sameHalf = mate !== undefined && half !== undefined && place(id) <= 2;
    const playIns = (rivals.get(seed) ?? []).filter(
      (r) => at.has(r) && pool(at.get(r)!) === pool(id),
    );
    const halves = sameHalf && half === layout.halfOf.get(seedOf.get(mate)!) ? 1000 : 0;
    return (pair ? 1_000_000 : 0) + halves + playIns.length;
  };
  const go = (k: number, sum: number): boolean => {
    if (sum >= target) return false;
    if (k === scoring.length) return true;
    const { seed, tier } = scoring[k]!;
    for (const id of tier.filter((t) => !seedOf.has(t))) {
      const added = cost(seed, id);
      at.set(seed, id);
      seedOf.set(id, seed);
      const found = go(k + 1, sum + added);
      at.delete(seed);
      seedOf.delete(id);
      if (found) return true;
    }
    return false;
  };
  return go(0, 0);
}

/** No swap of two entrants of one place lowers the score. */
function noSwapLowers(order: string[], who: Map<string, Who>, layout: SeedLayout): boolean {
  const score = scoreOf(order, who, layout);
  for (let s = 0; s < order.length; s++) {
    for (let t = s + 1; t < order.length; t++) {
      if (who.get(order[s]!)!.place !== who.get(order[t]!)!.place) continue;
      const swapped = [...order];
      [swapped[s], swapped[t]] = [swapped[t]!, swapped[s]!];
      if (scoreOf(swapped, who, layout) < score) return false;
    }
  }
  return true;
}

function check(sizes: number[], bracket: Bracket, missed: string[]) {
  const pools = poolsOf(sizes);
  const seated = new Set(
    buildCrossPoolSnakeRanking(pools)
      .slice(0, bracket.seats)
      .map((r) => r.entrantId),
  );
  const who = whoOf(pools, seated);
  const { seeds, exhaustive } = placePoolQualifiers(pools, seated, bracket.layout);
  const order = seeds.map((r) => r.entrantId);
  const name = `Pools [${sizes.join(', ')}], bracket ${bracket.name}`;
  expect(exhaustive, `${name}: exhaustive`).toBe(true);
  expect(
    seeds.map((r) => r.rank),
    name,
  ).toEqual(order.map((_, i) => i + 1));
  expect([...order].sort(), name).toEqual([...seated].sort());
  const places = order.map((id) => who.get(id)!.place);
  expect(places, `${name}: seeded place by place`).toEqual([...places].sort((a, b) => a - b));
  expect(noSwapLowers(order, who, bracket.layout), `${name}: a swap still lowers it`).toBe(true);
  const score = scoreOf(order, who, bracket.layout);
  if (score === 0) return;
  const shown = (n: number) =>
    `(${Math.floor(n / 1_000_000)}, ${Math.floor(n / 1000) % 1000}, ${n % 1000})`;
  if (ordersInside(order, who) <= BRUTE_MOST) {
    const best = bruteBest(order, who, bracket.layout);
    if (score > best) missed.push(`${name}: ${shown(score)}, best ${shown(best)}`);
  } else if (lowerExists(order, who, bracket.layout, score)) {
    missed.push(`${name}: ${shown(score)}, a lower score exists`);
  }
}

// Each grid test's time limit. The grid is heavy on purpose: "4 Pools of every size" checks
// 12,848 cases (0.5 s alone on a dev machine) and ran 5.1-5.6 s on CI (run 48982658254, both
// in the plain run under a non-UTC timezone and under coverage), past vitest's 5 s default;
// the whole file took 14 s there. 60 s leaves ten times CI's measure.
const GRID_LIMIT = { timeout: 60_000 };

describe('placePoolQualifiers over the grid: the best score inside places', GRID_LIMIT, () => {
  const regular = brackets(32);
  for (let count = 2; count <= 8; count++) {
    it(`${count} Pools, regular shapes, 4-32 seats`, () => {
      const missed: string[] = [];
      for (const sizes of regularShapes(count)) {
        for (const bracket of regular) check(sizes, bracket, missed);
      }
      expect(missed).toEqual([]);
    });
  }

  const small = brackets(8);
  for (let count = 2; count <= 4; count++) {
    it(`${count} Pools of every size 1-6, at most 8 seats`, () => {
      const missed: string[] = [];
      for (const sizes of unevenShapes(count)) {
        const total = sizes.reduce((a, b) => a + b, 0);
        for (const bracket of small.filter((b) => b.seats <= total)) check(sizes, bracket, missed);
      }
      expect(missed).toEqual([]);
    });
  }

  it('300 random cases: 2-8 Pools of 1-8, 4-32 seats', () => {
    const missed: string[] = [];
    for (const { sizes, bracket } of randomCases()) check(sizes, bracket, missed);
    expect(missed).toEqual([]);
  });
});
