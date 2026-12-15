import type { SupabaseClient } from '@supabase/supabase-js';
import {
  buildCrossPoolSnakeRanking,
  parseSeed,
  placePoolQualifiers,
  seedLayoutOf,
  type PoolRanking,
  type RankedEntrant,
  type SeedLayout,
} from '@myclash/rules/results';
import { replacedOut } from '@myclash/types/replaced-out';
import type { EntrantKind } from '../events/tournament-kind';
import { slotSideKeys, type EmbeddedSlotSides } from '../matches/bracket-slot-sides';
import { OwnWordsError } from '../../common/log-reason';
import { READ_PAGE } from '../../common/postgrest-in-list';
import { readEveryRowById } from '../../common/read-every-row-by-id';
import { orRefused } from './entrant-reads';

/**
 * The bracket seeding's rule for an entrant out of the Tournament (rulings 1342, 1364 "Skip only
 * if replaced", 1349, 1351, 1354; Call 90): at a fill, an out entrant gives its seat to an entrant
 * still in when one is left over (`replacedOut`), else it is seated at its rank's seed, so no seed
 * is left empty by it. An out entrant that holds a seeded slot is ranked as in by the drift check
 * and the automatic re-fill (`seatedSidesOf`); the organiser's button and the reseed rank every
 * out entrant as movable. An entrant out before the bracket was made gives its seat before one out
 * since (ruling 1365, `outTiersOf`). Single elimination only (`skipAppliesTo`).
 */

type Row = Record<string, unknown>;

/**
 * The entrants of the Tournament that are out, every one, by id, each with when its spell out
 * began (`out_since`, ruling 1365): an individual Tournament's Withdrawn or Disqualified
 * Registrations, a team Tournament's teams with an `out_status`.
 */
export async function outSinceByEntrantOf(
  db: SupabaseClient,
  tournamentId: string,
  kind: EntrantKind,
): Promise<Map<string, string | null>> {
  const team = kind === 'team';
  const { rows } = await orRefused(
    readEveryRowById<Row>((after) => {
      const scoped = db
        .from(team ? 'teams' : 'registrations')
        .select<string, Row>('id, out_since')
        .eq('tournament_id', tournamentId);
      const query = (
        team
          ? scoped.not('out_status', 'is', null)
          : scoped.in('status', ['withdrawn', 'disqualified'])
      ).order('id', { ascending: true });
      return (after === undefined ? query : query.gt('id', after)).limit(READ_PAGE);
    }),
  );
  return new Map(
    rows.map((row) => [String(row['id']), (row['out_since'] as string | null | undefined) ?? null]),
  );
}

/**
 * Out entrants in the order they went out (ruling 131: of two out on one bout, the first to leave
 * forfeits it): by `out_since`, one with none last, then by id.
 */
export function inOutOrder<T extends { id: string; outSince: string | null }>(sides: T[]): T[] {
  const at = (side: T) => {
    const time = Date.parse(side.outSince ?? '');
    return Number.isNaN(time) ? Infinity : time;
  };
  return [...sides].sort((a, b) => at(a) - at(b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** The out entrants a fill may replace: those `seated` does not hold (`'drop-all'`: every one). */
function movableOf(out: Iterable<string>, seated: ReadonlySet<string> | 'drop-all'): Set<string> {
  return new Set([...out].filter((id) => seated === 'drop-all' || !seated.has(id)));
}

/**
 * The out entrants a fill may replace, in the order they give their seat (ruling 1365): those out
 * already when the bracket phase was created (`outBefore`, never in the field it was made for)
 * give theirs first, then those out since (`madeWith`), each tier by rank.
 */
export interface OutTiers {
  madeWith: ReadonlySet<string>;
  outBefore: ReadonlySet<string>;
}

/** Nothing movable: a double-elimination bracket (ruling 1354). */
export const NONE_MOVABLE: OutTiers = { madeWith: new Set(), outBefore: new Set() };

/**
 * The movable out entrants (`movableOf`) split by `madeAt`, the bracket phase's `created_at`: out
 * strictly after it → `madeWith`, else `outBefore`. With an entrant to split, a `madeAt` that is
 * no time throws (a 500): `created_at` is NOT NULL, so only a read that lost the column sends one,
 * and silently it would put every out entrant "before". With nobody to split it decides nothing.
 */
export function outTiersOf(
  out: ReadonlyMap<string, string | null>,
  seated: ReadonlySet<string> | 'drop-all',
  madeAt: string,
): OutTiers {
  const movable = movableOf(out.keys(), seated);
  const made = Date.parse(madeAt);
  if (movable.size > 0 && Number.isNaN(made)) {
    throw new OwnWordsError('the bracket phase came without its creation time');
  }
  const before = (id: string) => !(Date.parse(out.get(id) ?? '') > made);
  return {
    madeWith: new Set([...movable].filter((id) => !before(id))),
    outBefore: new Set([...movable].filter(before)),
  };
}

/**
 * `seatRanking` over the two tiers: the `outBefore` rows keep only the seats every other row leaves
 * them, then the `madeWith` rows the seats the rows still ranked leave them. So an entrant out
 * before the bracket was made is seated only once every one out since is; the ranks are closed up
 * twice, which keeps them dense. An empty `outBefore` is one `seatRanking` (the first is the same
 * rows).
 */
export function seatRankingInTiers(
  rows: RankedEntrant[],
  tiers: OutTiers,
  seatCount: number,
): RankedEntrant[] {
  return seatRanking(seatRanking(rows, tiers.outBefore, seatCount), tiers.madeWith, seatCount);
}

/**
 * The ranking the seats are given from: the replaced rows dropped (`replacedOut`), and the ranks
 * closed up, each kept row's rank less the replaced rows ranked strictly above it, so the next
 * entrant takes the seed (`buildR1SeedingPlan` places by the rank's value). Ties stay ties. Nothing
 * replaced: the same rows, as the base ranked them.
 */
export function seatRanking(
  rows: RankedEntrant[],
  movable: ReadonlySet<string>,
  seatCount: number,
): RankedEntrant[] {
  const replaced = replacedOut(
    rows.map((row) => ({ rank: row.rank, movable: movable.has(row.entrantId) })),
    seatCount,
  );
  if (!replaced.includes(true)) return rows;
  return closedUp(rows, (_, index) => replaced[index]!);
}

/** The rows without the gone ones, each kept row's rank less the gone rows ranked above it. */
function closedUp(
  rows: RankedEntrant[],
  gone: (row: RankedEntrant, index: number) => boolean,
): RankedEntrant[] {
  const goneRanks = rows.filter(gone).map((row) => row.rank);
  return rows
    .filter((row, index) => !gone(row, index))
    .map((row) => ({
      ...row,
      rank: row.rank - goneRanks.filter((rank) => rank < row.rank).length,
    }));
}

/** Who a fill by Pool place seats, as seeds 1…n, and whether their placement was searched fully. */
export interface PoolPlaceSeating {
  rankings: RankedEntrant[];
  placementExhaustive: boolean;
}

/**
 * The fill by Pool place (slice 10 Call 8). A: the cross-Pool order over every place of every
 * Pool. B: one `seatRankingInTiers` over that whole order, so an out entrant gives her seat to
 * anyone still in, from any Pool, those out before the bracket was made first (rulings 1388,
 * 1365); the rows it drops are the replaced. C: each Pool without the replaced, its ranks closed
 * up, and the order made again, its first `seatCount` rows seated (ruling 1394: the Pools keep
 * their balance). Then their seeds, place by place, Pool-mates apart in round 1 where an order
 * inside the places can do it (`placePoolQualifiers`, ruling 1392). Nothing movable (a
 * double-elimination bracket, ruling 1354): B replaces nobody and C is A. A place with too few
 * seats gives them to its best by `overallRank` (decision 49), in A and in C.
 */
export function seatByPoolPlace(
  pools: PoolRanking[],
  tiers: OutTiers,
  seatCount: number,
  layout: SeedLayout,
  options: { overallRank?: ReadonlyMap<string, number>; budget?: number } = {},
): PoolPlaceSeating {
  const { overallRank, budget } = options;
  const order = buildCrossPoolSnakeRanking(pools, overallRank);
  const kept = new Set(seatRankingInTiers(order, tiers, seatCount).map((row) => row.entrantId));
  const replaced = new Set(order.map((row) => row.entrantId).filter((id) => !kept.has(id)));
  const poolsC = pools.map((pool) => ({
    poolId: pool.poolId,
    rows: closedUp(pool.rows, (row) => replaced.has(row.entrantId)),
  }));
  const seated = buildCrossPoolSnakeRanking(poolsC, overallRank).slice(0, seatCount);
  const ids = new Set(seated.map((row) => row.entrantId));
  const { seeds, exhaustive } = placePoolQualifiers(poolsC, ids, layout, budget);
  return { rankings: seeds, placementExhaustive: exhaustive };
}

interface SeedSides {
  seedA: number | null;
  seedB: number | null;
}

/** The seats of the first-round slots in hand: each side whose source is a seed. */
export function seatCountOf(slots: readonly SeedSides[]): number {
  return slots.reduce(
    (count, slot) => count + (slot.seedA !== null ? 1 : 0) + (slot.seedB !== null ? 1 : 0),
    0,
  );
}

/** A round-0 or round-1 `bracket_slots` row, the columns the seed layout reads. */
interface LayoutRow {
  round: number;
  position: number;
  source_a_ref: string | null;
  source_b_ref: string | null;
}

/** The seed layout of these slot rows: the fill's and the drift's one reading (Call 11). */
export function seedLayoutOfRows(rows: readonly LayoutRow[]): SeedLayout {
  return seedLayoutOf(
    rows.map((row) => ({
      round: row.round,
      position: row.position,
      sourceARef: row.source_a_ref,
      sourceBRef: row.source_b_ref,
    })),
  );
}

/** A first-round slot's seeds, and who holds each side (`sideKey`: a Fighter or a team). */
export interface HeldSeedSides extends SeedSides {
  id: string;
  position: number;
  entrantAId: string | null;
  entrantBId: string | null;
}

/**
 * The round-0 and round-1 slots of a bracket read, each with its seeds and who holds each side
 * (Call 13): the drift's and the empty count's one reading. Later rounds hold no seed.
 */
export function seedSidesOf(
  rows: readonly (EmbeddedSlotSides & LayoutRow & { id: string })[],
): HeldSeedSides[] {
  return rows
    .filter((row) => row.round === 0 || row.round === 1)
    .map((row) => {
      const sides = slotSideKeys(row);
      return {
        id: row.id,
        position: row.position,
        seedA: parseSeed(row.source_a_ref),
        seedB: parseSeed(row.source_b_ref),
        entrantAId: sides.a,
        entrantBId: sides.b,
      };
    });
}

/**
 * The seed sides that hold nobody (Call 12): the first-round places a fill left empty (fewer
 * entrants ranked than places), or cleared since. A side fed by a bout, or a bye, is no seed.
 */
export function emptySeatCountOf(
  slots: readonly (SeedSides & { entrantAId: string | null; entrantBId: string | null })[],
): number {
  return slots.reduce(
    (count, slot) =>
      count +
      (slot.seedA !== null && !slot.entrantAId ? 1 : 0) +
      (slot.seedB !== null && !slot.entrantBId ? 1 : 0),
    0,
  );
}

/** The entrants that hold a seeded side of these slots: ranked as in by the drift and the re-fill. */
export function seatedSidesOf(
  slots: readonly (SeedSides & { entrantAId: string | null; entrantBId: string | null })[],
): Set<string> {
  const seated = new Set<string>();
  for (const slot of slots) {
    if (slot.seedA !== null && slot.entrantAId) seated.add(slot.entrantAId);
    if (slot.seedB !== null && slot.entrantBId) seated.add(slot.entrantBId);
  }
  return seated;
}

/**
 * Ruling 1354: a double-elimination bracket moves nobody. By Pool place or overall rank an out
 * entrant keeps her seed there; by rating, draw or seed the list leaves the out entrants out.
 */
export function skipAppliesTo(phaseType: string): boolean {
  return phaseType === 'single_elim';
}
