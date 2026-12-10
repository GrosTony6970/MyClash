import type { SupabaseClient } from '@supabase/supabase-js';
import type { RankedEntrant } from '@myclash/rules/results';
import { replacedOut } from '@myclash/types/team-out';
import { READ_PAGE } from '../../common/postgrest-in-list';
import { readEveryRowById } from '../../common/read-every-row-by-id';
import { orRefused } from './entrant-reads';

/**
 * The bracket seeding's rule for an entrant out of the Tournament (rulings 1342, 1364 "Skip only
 * if replaced", 1349, 1351, 1354; Call 90): at a fill, an out entrant gives its seat to an entrant
 * still in when one is left over (`replacedOut`), else it is seated at its rank's seed, so no seed
 * is left empty by it. An out entrant that holds a seeded slot is ranked as in by the drift check
 * and the automatic re-fill (`seatedSidesOf`); the organiser's button and the reseed rank every
 * out entrant as movable. Single elimination only (`skipAppliesTo`).
 */

type Row = Record<string, unknown>;

/** The Registrations of the Tournament that are out: Withdrawn or Disqualified. Every one, by id. */
export async function outRegistrationIdsOf(
  db: SupabaseClient,
  tournamentId: string,
): Promise<Set<string>> {
  const { rows } = await orRefused(
    readEveryRowById<Row>((after) => {
      const query = db
        .from('registrations')
        .select('id')
        .eq('tournament_id', tournamentId)
        .in('status', ['withdrawn', 'disqualified'])
        .order('id', { ascending: true });
      return (after === undefined ? query : query.gt('id', after)).limit(READ_PAGE);
    }),
  );
  return new Set(rows.map((row) => String(row['id'])));
}

/** The out entrants a fill may replace: those `seated` does not hold (`'drop-all'`: every one). */
export function movableOf(
  out: Iterable<string>,
  seated: ReadonlySet<string> | 'drop-all',
): Set<string> {
  return new Set([...out].filter((id) => seated === 'drop-all' || !seated.has(id)));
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
  const goneRanks = rows.filter((_, index) => replaced[index]).map((row) => row.rank);
  return rows
    .filter((_, index) => !replaced[index])
    .map((row) => ({
      ...row,
      rank: row.rank - goneRanks.filter((rank) => rank < row.rank).length,
    }));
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

/** Ruling 1354: a double-elimination bracket moves nobody; an out entrant keeps its seed there. */
export function skipAppliesTo(phaseType: string): boolean {
  return phaseType === 'single_elim';
}
