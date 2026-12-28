/**
 * The referee places of the Pools nobody holds (UX U18). Pure: no I/O.
 *
 * "Every Pool has a referee" was true with one person in one of three roles. A Pool's crew has the
 * places the Tournament's Staffing gives it; a place is empty when one of the Pool's bouts has fewer
 * referees than that. Who referees a bout is `winningAssignmentRows`' answer, as on the board.
 */
import { winningAssignmentRows } from '../matches/resolve-match-referees';
import type { ReadinessRows } from './event-readiness';

type Duty = ReadinessRows['refereeAssignments'][number];

export interface PoolPlacesShort {
  /** Pools with at least one empty place. */
  pools: number;
  places: number;
}

export function emptyPoolPlaces(
  poolIds: readonly string[],
  places: number,
  rows: Pick<ReadinessRows, 'matches' | 'refereeAssignments'>,
): PoolPlacesShort {
  const short: PoolPlacesShort = { pools: 0, places: 0 };
  for (const poolId of poolIds) {
    const empty = Math.max(0, places - smallestCrew(poolId, rows));
    if (empty === 0) continue;
    short.pools += 1;
    short.places += empty;
  }
  return short;
}

/** The fewest referees one bout of the Pool has; on a Pool with no bout, those of the whole Pool. */
function smallestCrew(
  poolId: string,
  { matches, refereeAssignments }: Pick<ReadinessRows, 'matches' | 'refereeAssignments'>,
): number {
  const bouts = matches.filter((m) => m.pool_id === poolId && m.status !== 'voided');
  const boutIds = new Set(bouts.map((bout) => bout.id));
  const scoped = refereeAssignments
    .filter((duty) => duty.pool_id === poolId || (duty.match_id && boutIds.has(duty.match_id)))
    .map((duty) => ({
      scopeType: duty.pool_id ? 'pool' : 'match',
      matchId: duty.match_id,
      poolId: duty.pool_id,
      liceId: null,
      role: duty.role,
      duty,
    }));
  if (bouts.length === 0) return crewSize(scoped.map((row) => row.duty));
  return Math.min(
    ...bouts.map((bout) =>
      crewSize(
        winningAssignmentRows(scoped, { matchId: bout.id, poolId, liceId: null }).map(
          (row) => row.duty,
        ),
      ),
    ),
  );
}

/** One person in two roles holds two places. */
const crewSize = (duties: readonly Duty[]) =>
  new Set(duties.map((duty) => `${duty.role ?? ''}\x00${duty.person_id}`)).size;
