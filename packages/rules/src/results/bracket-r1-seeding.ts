import {
  bestInsidePlaces,
  lowers,
  PLACEMENT_BUDGET,
  type PlacementScore,
} from './bracket-r1-placement-search';

export interface RankedEntrant {
  rank: number;
  entrantId: string;
}

export interface BracketR1Slot {
  id: string;
  position: number;
  /**
   * Intended seed numbers for each side, parsed from
   * bracket_slots.source_a_ref / source_b_ref ("seed N"). `null` for
   * non-seed sources (a "bye", or a play-in feeder like "winner of R0Px").
   */
  seedA: number | null;
  seedB: number | null;
}

export interface SlotSeedUpdate {
  slotId: string;
  entrantAId: string | null;
  entrantBId: string | null;
}

export interface PoolRanking {
  poolId: string;
  rows: Array<{ rank: number; entrantId: string }>;
}

/**
 * Parse the seed integer from a bracket slot source ref. The bracket generator
 * (packages/rulesets single-elim/double-elim) labels seeded R1 sides as
 * "seed N" (single space). Byes and play-in feeders ("winner of R0Px") return
 * null so those sides stay empty.
 */
export function parseSeed(ref: string | null | undefined): number | null {
  if (!ref) return null;
  const m = /^seed (\d+)$/.exec(ref);
  return m ? Number(m[1]) : null;
}

/**
 * Place each ranked fighter into the bracket R1 slot SIDE whose intended seed
 * equals their rank. The bracket_slots already encode the canonical standard
 * seed distribution in their source refs (seed K vs seed size+1−K, with seed 1
 * and seed 2 in opposite halves, top seeds protected from meeting early), so we
 * map rank K → the side labelled "seed K".
 *
 * This replaces the old (2P−1, 2P) adjacent pairing, which ignored the seed
 * labels and filled slots sequentially — collapsing ranks 1 & 2 (e.g. two pool
 * winners) into the same first-round match.
 *
 * A seed with no matching rank leaves that side null: the bout waits for a side
 * (a fill makes no bye; `advanceByeSlots` moves only a generator's `bye` side).
 */
export function buildR1SeedingPlan(
  rankings: RankedEntrant[],
  slots: BracketR1Slot[],
): SlotSeedUpdate[] {
  const byRank = new Map<number, string>();
  for (const r of rankings) byRank.set(r.rank, r.entrantId);
  return slots.map((slot) => ({
    slotId: slot.id,
    entrantAId: slot.seedA == null ? null : (byRank.get(slot.seedA) ?? null),
    entrantBId: slot.seedB == null ? null : (byRank.get(slot.seedB) ?? null),
  }));
}

/**
 * Which R1 slots no longer hold the fighters the current standings would put
 * there. Pure, so "is this bracket seeded from stale standings?" is answerable
 * on a READ without touching anything.
 *
 * Sound because the plan is deterministic: `populateBracket` reuses the
 * persisted `seedingRandomSeed` and every ranker pre-sorts by id, so
 * recomputing reproduces the draw exactly. A reseed by draw draws fresh and
 * stores its seed before any slot, so the drift replays it too.
 *
 * A side whose `seed*` is NULL is SKIPPED, not compared. `buildR1SeedingPlan`
 * writes null for a non-seed side, but a play-in slot's side B is legitimately
 * filled by advancement — comparing it would report every play-in bracket as
 * permanently drifted the moment its first qualifier came through.
 */
export function diffR1SeedingPlan(
  plan: SlotSeedUpdate[],
  slots: Array<{
    id: string;
    seedA: number | null;
    seedB: number | null;
    entrantAId: string | null;
    entrantBId: string | null;
  }>,
): string[] {
  const bySlotId = new Map(slots.map((slot) => [slot.id, slot]));
  const changed: string[] = [];
  for (const update of plan) {
    const slot = bySlotId.get(update.slotId);
    if (!slot) continue;
    const aDrifted = slot.seedA != null && slot.entrantAId !== update.entrantAId;
    const bDrifted = slot.seedB != null && slot.entrantBId !== update.entrantBId;
    if (aDrifted || bDrifted) changed.push(update.slotId);
  }
  return changed;
}

/**
 * Does this seeding strategy order the draw from RESULTS?
 *
 * Only pool and Swiss standings do. `registration-seed`, `by-rating` and
 * `random` re-order the whole draw whenever anyone withdraws — a rating
 * refresh or a withdrawal would make the recomputed plan differ from a
 * perfectly correct bracket, so a drift banner fed by them cries wolf on every
 * roster edit.
 *
 * `poolStandingsAvailable` is what `populateBracket` actually branches on: no
 * pool phase (or no standings service) sends every non-rating, non-random,
 * non-Swiss strategy down the registration-seed fallback.
 */
export function seedingSourceKind(
  strategy: string,
  poolStandingsAvailable: boolean,
): 'pool' | 'swiss' | 'static' {
  if (strategy === 'by-swiss-rank') return 'swiss';
  if (strategy === 'by-rating' || strategy === 'random') return 'static';
  return poolStandingsAvailable ? 'pool' : 'static';
}

/**
 * The cross-Pool order: the order of preference, place by place. Place 1
 * takes every Pool's #1 in Pool order, place 2 every Pool's #2 in REVERSED
 * Pool order, place 3 in Pool order, … through `topN` places, or every place
 * (the longest Pool's length) when no `topN` is given. Every Pool's place n
 * comes before any Pool's place n + 1, so the first S rows are who a bracket
 * of S seats takes. A Pool's place n is its n-th row by rank (`byPlace`), so a
 * rank tie or gap loses no row. A Pool with no place n is skipped, leaving the
 * ranking dense.
 *
 * It says nothing about who meets whom: with an even number of Pools, seeding
 * this list as it is pairs Pool-mates in round 1. `placePoolQualifiers` gives
 * the seats their seeds.
 */
export function buildCrossPoolSnakeRanking(pools: PoolRanking[], topN?: number): RankedEntrant[] {
  const placed = pools.map(byPlace);
  const places = topN ?? Math.max(0, ...placed.map((rows) => rows.length));
  const out: RankedEntrant[] = [];
  for (let n = 1; n <= places; n++) {
    const order = n % 2 === 1 ? placed : [...placed].reverse();
    for (const rows of order) {
      const row = rows[n - 1];
      if (row) out.push({ rank: out.length + 1, entrantId: row.entrantId });
    }
  }
  return out;
}

/** A Pool's rows in place order: by rank, a tie in the rows' order. The one reading of a place. */
function byPlace(pool: PoolRanking): PoolRanking['rows'] {
  return [...pool.rows].sort((a, b) => a.rank - b.rank);
}

// ── The placement by Pool place (ruling 1392) ───────────────────────────────

export type DrawHalf = 'top' | 'bottom';

/**
 * Where each seed meets the draw, read from a bracket's round-0 and round-1
 * slots. `halfOf`: the half of the draw a seed sits in (empty when round 1 has
 * a single slot: no halves). `opponentOf`: a seed's first-round opponent, only
 * where both sides of a slot are seeds. A seed facing a play-in winner or a
 * bye has no first-round opponent.
 */
export interface SeedLayout {
  halfOf: ReadonlyMap<number, DrawHalf>;
  opponentOf: ReadonlyMap<number, number>;
}

/** The fields of a bracket slot the layout reads (`bracket_slots`' own). */
export interface SeedLayoutSlot {
  round: number;
  position: number;
  sourceARef: string | null;
  sourceBRef: string | null;
}

/** A round-1 side fed by play-in n (single elimination, or double's `WBR0P`). */
const PLAY_IN_REF = /^winner of (?:WB)?R0P(\d+)$/;

/**
 * An R1 slot at position ≤ R1-slot-count / 2 is the top half; an R0 slot
 * takes the half of the R1 slot its winner feeds. Only rounds 0 and 1 are
 * read: a losers bracket starts at a later round.
 */
export function seedLayoutOf(slots: readonly SeedLayoutSlot[]): SeedLayout {
  const roundOne = slots.filter((slot) => slot.round === 1);
  const halfOf = new Map<number, DrawHalf>();
  const opponentOf = new Map<number, number>();
  const playInHalf = new Map<number, DrawHalf>();
  for (const slot of roundOne) {
    pairSeeds(slot, opponentOf);
    if (roundOne.length < 2) continue;
    const half: DrawHalf = slot.position <= roundOne.length / 2 ? 'top' : 'bottom';
    for (const ref of [slot.sourceARef, slot.sourceBRef]) {
      const seed = parseSeed(ref);
      if (seed !== null) halfOf.set(seed, half);
      const playIn = PLAY_IN_REF.exec(ref ?? '');
      if (playIn) playInHalf.set(Number(playIn[1]), half);
    }
  }
  for (const slot of slots.filter((s) => s.round === 0)) {
    pairSeeds(slot, opponentOf);
    const half = playInHalf.get(slot.position);
    if (half === undefined) continue;
    for (const ref of [slot.sourceARef, slot.sourceBRef]) {
      const seed = parseSeed(ref);
      if (seed !== null) halfOf.set(seed, half);
    }
  }
  return { halfOf, opponentOf };
}

function pairSeeds(slot: SeedLayoutSlot, opponentOf: Map<number, number>): void {
  const a = parseSeed(slot.sourceARef);
  const b = parseSeed(slot.sourceBRef);
  if (a === null || b === null) return;
  opponentOf.set(a, b);
  opponentOf.set(b, a);
}

/** A seated entrant: her Pool (its index) and her place among its seated. */
interface Seatable {
  entrantId: string;
  pool: number;
  place: number;
}

/** Each Pool's seated entrants by rank, their places counted 1, 2, … among them. */
function poolPlacesOf(pools: PoolRanking[], seated: ReadonlySet<string>): Seatable[][] {
  return pools.map((pool, index) =>
    byPlace(pool)
      .filter((row) => seated.has(row.entrantId))
      .map((row, i) => ({ entrantId: row.entrantId, pool: index, place: i + 1 })),
  );
}

/** Tier p = the place-p entrants, in Pool order for an odd p, reversed for an even p. */
function tiersOf(byPool: Seatable[][]): Seatable[][] {
  const depth = Math.max(0, ...byPool.map((rows) => rows.length));
  const tiers: Seatable[][] = [];
  for (let p = 1; p <= depth; p++) {
    const tier = byPool.flatMap((rows) => (rows[p - 1] ? [rows[p - 1]!] : []));
    tiers.push(p % 2 === 1 ? tier : tier.reverse());
  }
  return tiers;
}

function sameHalf(layout: SeedLayout, seed: number, other: number | undefined): boolean {
  const half = layout.halfOf.get(seed);
  return half !== undefined && other !== undefined && half === layout.halfOf.get(other);
}

/**
 * The entrant seed `seed` takes, from its tier's entrants not yet placed, in
 * tier order: the first that (R1) is not of the Pool of the seed's first-round
 * opponent when that opponent is placed, and (R2) as her Pool's place 2, does
 * not sit in the half of her Pool's place 1. None: the first that meets R1.
 * None: the first.
 */
function pickFor(
  seed: number,
  left: Seatable[],
  bySeed: ReadonlyMap<number, Seatable>,
  winnerSeed: ReadonlyMap<number, number>,
  layout: SeedLayout,
): Seatable {
  const opponentSeed = layout.opponentOf.get(seed);
  const opponent = opponentSeed === undefined ? undefined : bySeed.get(opponentSeed);
  const meetsR1 = (c: Seatable) => opponent === undefined || opponent.pool !== c.pool;
  const meetsR2 = (c: Seatable) => c.place !== 2 || !sameHalf(layout, seed, winnerSeed.get(c.pool));
  return left.find((c) => meetsR1(c) && meetsR2(c)) ?? left.find(meetsR1) ?? left[0]!;
}

/** Tier by tier, seeds ascending: the greedy choice. Index i holds seed i + 1. */
function greedyOrder(tiers: Seatable[][], layout: SeedLayout): Seatable[] {
  const bySeed = new Map<number, Seatable>();
  const winnerSeed = new Map<number, number>();
  for (const tier of tiers) {
    const left = [...tier];
    while (left.length > 0) {
      const seed = bySeed.size + 1;
      const pick = pickFor(seed, left, bySeed, winnerSeed, layout);
      left.splice(left.indexOf(pick), 1);
      bySeed.set(seed, pick);
      if (pick.place === 1) winnerSeed.set(pick.pool, seed);
    }
  }
  return [...bySeed.values()];
}

/** (first-round Pool-mate pairs, Pool seconds in their place 1's half). */
function scoreOf(order: readonly Seatable[], layout: SeedLayout): PlacementScore {
  const winnerSeed = new Map<number, number>();
  order.forEach((e, i) => e.place === 1 && winnerSeed.set(e.pool, i + 1));
  let pairs = 0;
  let halves = 0;
  order.forEach((e, i) => {
    const seed = i + 1;
    const opponent = layout.opponentOf.get(seed);
    if (opponent !== undefined && opponent > seed && order[opponent - 1]?.pool === e.pool) pairs++;
    if (e.place === 2 && sameHalf(layout, seed, winnerSeed.get(e.pool))) halves++;
  });
  return [pairs, halves];
}

interface Scored {
  order: Seatable[];
  score: PlacementScore;
}

/** The first swap of two entrants of one place that lowers the score: seed s ascending, then t. */
function firstLoweringSwap({ order, score }: Scored, layout: SeedLayout): Scored | null {
  for (let s = 0; s < order.length; s++) {
    for (let t = s + 1; t < order.length; t++) {
      if (order[s]!.place !== order[t]!.place) continue;
      const swapped = [...order];
      [swapped[s], swapped[t]] = [swapped[t]!, swapped[s]!];
      const next = scoreOf(swapped, layout);
      if (lowers(next, score)) return { order: swapped, score: next };
    }
  }
  return null;
}

/**
 * While a swap of two entrants of the same place (any place) lowers the score,
 * take the first and look again: the quick answer, and the incumbent of the
 * exact search. It ends: every swap lowers the score.
 */
function repair(order: Seatable[], layout: SeedLayout): Scored {
  let current: Scored = { order, score: scoreOf(order, layout) };
  let next = firstLoweringSwap(current, layout);
  while (next) {
    current = next;
    next = firstLoweringSwap(current, layout);
  }
  return current;
}

/** The seats' seeds, rank = seed 1…n, and whether the search for them was exhaustive. */
export interface Placement {
  seeds: RankedEntrant[];
  exhaustive: boolean;
}

/**
 * The seats' seeds, place by place (ruling 1392): a Pool's 1st is never seeded
 * below another Pool's 2nd (ruling 1396), and among every order inside each
 * place the one with the lowest score: first-round Pool-mate pairs first, then
 * Pool seconds in their Pool winner's half. The greedy choice and one-swap
 * repair answer most brackets at once (score (0, 0)); above it an exact search
 * (`bestInsidePlaces`) runs within `budget` orders, and `exhaustive` is false
 * when it ran out (the best found is kept, never worse than the repair's).
 * Pass the Pools' rows as the seating left them; `seated` is who takes a seat,
 * a subset of those rows (an id in no Pool is not placed). Places are counted
 * among the seated, so a replaced Pool winner's Pool-mates move up a place.
 * Answers the seated only. Where the cross-Pool order already keeps Pool-mates
 * apart (an odd number of Pools in the common sizes), it answers that order.
 */
export function placePoolQualifiers(
  pools: PoolRanking[],
  seated: ReadonlySet<string>,
  layout: SeedLayout,
  budget = PLACEMENT_BUDGET,
): Placement {
  const quick = repair(greedyOrder(tiersOf(poolPlacesOf(pools, seated)), layout), layout);
  const best =
    quick.score[0] === 0 && quick.score[1] === 0
      ? { order: quick.order, exhaustive: true }
      : bestInsidePlaces(quick.order, quick.score, layout, budget);
  return {
    seeds: best.order.map((e, i) => ({ rank: i + 1, entrantId: e.entrantId })),
    exhaustive: best.exhaustive,
  };
}
