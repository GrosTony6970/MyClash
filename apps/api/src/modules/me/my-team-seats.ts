import type { SupabaseClient } from '@supabase/supabase-js';
import { inListChunks } from '../../common/postgrest-in-list';
import { PageReadFailed } from '../../common/read-every-row-by-id';
import { liveSeatsOf, type LiveSeat } from '../teams/team-roster-read';

/**
 * Her live seats on teams, for "my events" (slice 1c-2b, call 11; ruling 1137). A team
 * Tournament has no Registration: her seat, a Slot or a Reserve's place, is her entry there. A
 * Reserve fights every team Match like a Slot holder (ruling 1106).
 */
export interface MySeat {
  tournamentId: string;
  teamId: string;
  teamName: string;
  /** The Slot number; null for a Reserve. */
  position: number | null;
  /** Her team's Pool; null while the team sits in none. */
  poolName: string | null;
}

/**
 * The live seats of her claimed Persons (`liveSeatsOf`, the one seat reader), each with her
 * team's Pool, read by `team_id`. A failed read fails the list (ruling 461): read as "no seat",
 * her team Tournament would vanish without a word.
 */
export async function readMySeats(db: SupabaseClient, personIds: string[]): Promise<MySeat[]> {
  let seats: LiveSeat[];
  try {
    seats = await liveSeatsOf(db, personIds);
  } catch (err) {
    if (err instanceof PageReadFailed) {
      throw new Error(`My events: team seats not read: ${err.message}`, { cause: err });
    }
    throw err;
  }
  if (seats.length === 0) return [];
  const pools = await teamPoolNames(db, [...new Set(seats.map((s) => s.teamId))]);
  return seats.map((s) => ({
    tournamentId: s.tournamentId,
    teamId: s.teamId,
    // The team's row comes with the seat (a foreign key); `liveSeatsOf` types it nullable.
    teamName: s.teamName ?? '',
    position: s.position,
    poolName: pools.get(s.teamId) ?? null,
  }));
}

/**
 * The Pool of each of these teams, by team id, as her Registrations' Pools are read. In pieces of
 * 200 ids, so a long list stays inside one request line; a team sits in few Pools, so a piece is
 * not paged.
 */
async function teamPoolNames(db: SupabaseClient, teamIds: string[]): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  for (const piece of inListChunks(teamIds)) {
    const { data, error } = await db
      .from('pool_members')
      .select('team_id, pools ( name )')
      .in('team_id', piece);
    if (error) throw new Error(`My events: Pools not read: ${error.message}`);
    for (const row of (data ?? []) as Array<{ team_id: string; pools: unknown }>) {
      const pool = (Array.isArray(row.pools) ? row.pools[0] : row.pools) as {
        name?: string;
      } | null;
      if (pool?.name) names.set(row.team_id, pool.name);
    }
  }
  return names;
}
