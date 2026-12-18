import type { SupabaseClient } from '@supabase/supabase-js';
import type { PoolTier } from '@myclash/types/tournament-format';
import { inListChunks } from '../../common/postgrest-in-list';
import { PageReadFailed } from '../../common/read-every-row-by-id';
import { lastRoundSeats, type LastRoundSeat } from '../phases/last-round-pool';
import { boutsFoughtBy, type FoughtBout } from '../teams/fought-bouts';
import type { LiveSeat } from '../teams/team-roster-read';

/**
 * Her entry in a team Tournament, for "my events" (slice 1c-2b, call 11; ruling 1137). A team
 * Tournament has no Registration: her seat, a Slot or a Reserve's place, is her entry there. A
 * Reserve fights every team Match like a Slot holder (ruling 1106). A Tournament she fought in and
 * holds no live seat in is hers too, by the team she last fought for (ruling 1182).
 */
export interface MySeat {
  tournamentId: string;
  teamId: string;
  teamName: string;
  /** The Slot number, the one she held for a team she left; null for a Reserve. */
  position: number | null;
  /** Her team's Pool; null while the team sits in none. */
  poolName: string | null;
  /** Its level, in a round with levels (slice 6 part 2); null otherwise. */
  poolTier: PoolTier | null;
  /** Whether she is on the team now: only then are its bouts not finished hers (ruling 1189). */
  live: boolean;
  /** How many finished bouts she fought in the Tournament, for any team of it. */
  fought: number;
}

/**
 * Her seats, the live ones of her claimed Persons, then one per Tournament she left and fought in,
 * both from one read of her rows (`boutsFoughtBy`), each with the team's Pool, read by `team_id`.
 * A failed read fails the list (ruling 461): read as "no seat", her team Tournament would vanish
 * without a word.
 */
export async function readMySeats(db: SupabaseClient, personIds: string[]): Promise<MySeat[]> {
  const { liveSeats: live, fought: bouts } = await boutsFoughtBy(db, personIds).catch(
    notRead('team seats and bouts'),
  );
  const fought = [...bouts.values()].flat();
  const held = new Set(live.map((seat) => seat.tournamentId));
  // Her bouts are in the order they were fought, so the last one of a Tournament stays.
  const left = new Map(
    fought.flatMap((bout) => (held.has(bout.tournamentId) ? [] : [[bout.tournamentId, bout]])),
  );
  const seats = [...live, ...left.values()];
  if (seats.length === 0) return [];
  const pools = await teamPoolNames(db, [...new Set(seats.map((s) => s.teamId))]);
  return seats.map((s: LiveSeat | FoughtBout) => ({
    tournamentId: s.tournamentId,
    teamId: s.teamId,
    // The team's row comes with the seat (a foreign key); both reads type it nullable.
    teamName: s.teamName ?? '',
    position: s.position,
    poolName: pools.get(s.teamId)?.name ?? null,
    poolTier: pools.get(s.teamId)?.tier ?? null,
    live: held.has(s.tournamentId),
    fought: fought.filter((bout) => bout.tournamentId === s.tournamentId).length,
  }));
}

/** Fails the list, in the words of the read that failed. */
function notRead(what: string) {
  return (err: unknown): never => {
    if (err instanceof PageReadFailed) {
      throw new Error(`My events: ${what} not read: ${err.message}`, { cause: err });
    }
    throw err;
  };
}

/**
 * The Pool of each of these teams, by team id, as her Registrations' Pools are read. In pieces of
 * 200 ids, so a long list stays inside one request line; a team sits in few Pools, so a piece is
 * not paged.
 */
async function teamPoolNames(
  db: SupabaseClient,
  teamIds: string[],
): Promise<Map<string, LastRoundSeat>> {
  const names = new Map<string, LastRoundSeat>();
  for (const piece of inListChunks(teamIds)) {
    // The Pool of the last pool round the team sits in (ruling 1427), as a Fighter's card reads it.
    const { data, error } = await db
      .from('pool_members')
      .select('team_id, pools ( name, tier, phases ( round ) )')
      .in('team_id', piece);
    if (error) throw new Error(`My events: Pools not read: ${error.message}`);
    for (const [teamId, seat] of lastRoundSeats(data ?? [], 'team_id')) {
      if (seat.name) names.set(teamId, seat);
    }
  }
  return names;
}
