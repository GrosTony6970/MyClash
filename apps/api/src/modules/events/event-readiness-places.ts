/**
 * The referee places of the Pools nobody holds (UX U18). Pure: no I/O.
 *
 * "Every Pool has a referee" was true with one person in one of three roles. A Pool's crew has the
 * places the Tournament's Staffing gives it; a place is empty when nobody of one of the Pool's bouts
 * holds a role it takes, and two people in one role fill one place of that role. Who referees a bout
 * is `winningAssignmentRows`' answer, as on the board.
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
  places: readonly (readonly string[])[],
  rows: Pick<ReadinessRows, 'matches' | 'refereeAssignments'>,
): PoolPlacesShort {
  const short: PoolPlacesShort = { pools: 0, places: 0 };
  for (const poolId of poolIds) {
    const empty = Math.max(...crewsOf(poolId, rows).map((crew) => emptyIn(places, crew)));
    if (empty === 0) continue;
    short.pools += 1;
    short.places += empty;
  }
  return short;
}

/** The places nobody of the crew holds: each person's role fills one, the choosiest place first. */
function emptyIn(places: readonly (readonly string[])[], crew: readonly Duty[]): number {
  const held = new Set(crew.map((duty) => `${duty.role ?? ''}\x00${duty.person_id}`));
  const roles = [...held].map((key) => key.split('\x00')[0]!);
  return [...places]
    .sort((a, b) => a.length - b.length)
    .filter((takes) => {
      const at = roles.findIndex((role) => takes.includes(role));
      if (at < 0) return true;
      roles.splice(at, 1);
      return false;
    }).length;
}

/** The crew of each bout of the Pool; on a Pool with no bout, that of the whole Pool. */
function crewsOf(
  poolId: string,
  { matches, refereeAssignments }: Pick<ReadinessRows, 'matches' | 'refereeAssignments'>,
): Duty[][] {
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
  if (bouts.length === 0) return [scoped.map((row) => row.duty)];
  return bouts.map((bout) =>
    winningAssignmentRows(scoped, { matchId: bout.id, poolId, liceId: null }).map(
      (row) => row.duty,
    ),
  );
}
