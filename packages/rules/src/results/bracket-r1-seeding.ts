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
 * Flatten per-pool rankings into a single rank list using
 * cross-pool snake: round 1 takes #1 from every pool in pool
 * order, round 2 takes #2 in REVERSED pool order, round 3 in
 * pool order, … alternating through topN places. Same-pool
 * fighters land far apart in the flat list, so the bracket
 * pairing places them in opposite halves of the draw. Missing
 * rows (uneven pool sizes) are skipped, leaving the ranking
 * dense. A flat list shorter than the seats leaves the last
 * seed sides empty, not byes.
 */
export function buildCrossPoolSnakeRanking(pools: PoolRanking[], topN: number): RankedEntrant[] {
  const out: RankedEntrant[] = [];
  let nextRank = 1;
  for (let n = 1; n <= topN; n++) {
    const order = n % 2 === 1 ? pools : [...pools].reverse();
    for (const pool of order) {
      const row = pool.rows.find((r) => r.rank === n);
      if (!row) continue;
      out.push({ rank: nextRank++, entrantId: row.entrantId });
    }
  }
  return out;
}
