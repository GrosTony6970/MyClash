import type { SupabaseClient } from '@supabase/supabase-js';
import { databaseFailed } from '../../../common/database-failed';
import { inListChunks } from '../../../common/postgrest-in-list';
import { teamRostersOf } from '../../teams/team-roster-read';

/** One person told at a draw: their account, and their email when they have one. */
export interface Recipient {
  userId: string;
  email: string | null;
}

/** Who hears a draw: each entrant's names (a team's, null for a Fighter's) and its recipients. */
export interface Audience {
  names: ReadonlyMap<string, string> | null;
  to: ReadonlyMap<string, Recipient[]>;
}

/**
 * A team Tournament's audience at the draw of a pool round (ruling 1434): each team's name, and
 * every live member of its roster with an account, a Slot holder or a Reserve (`teamRostersOf`).
 * A member with no account is told nothing; a team with no named member has nobody to tell.
 */
export async function teamAudienceOf(db: SupabaseClient, tournamentId: string): Promise<Audience> {
  const rosters = await teamRostersOf(db, { tournamentIds: [tournamentId] });
  const people = await accountsOf(
    db,
    rosters.flatMap((roster) => roster.members.map((member) => member.personId)),
  );
  return {
    names: new Map(rosters.map((roster) => [roster.teamId, roster.name])),
    to: new Map(
      rosters.map((roster) => [
        roster.teamId,
        roster.members.flatMap((member) => people.get(member.personId) ?? []),
      ]),
    ),
  };
}

/** Each Person's account and email; one with no account is left out. */
async function accountsOf(
  db: SupabaseClient,
  personIds: readonly string[],
): Promise<Map<string, Recipient>> {
  const accounts = new Map<string, Recipient>();
  for (const piece of inListChunks([...new Set(personIds)])) {
    const { data, error } = await db
      .from('persons')
      .select('id, claimed_by_user_id, email')
      .in('id', piece);
    if (error) throw databaseFailed('the read of persons', error);
    for (const row of (data ?? []) as Array<{
      id: string;
      claimed_by_user_id: string | null;
      email: string | null;
    }>) {
      if (row.claimed_by_user_id) {
        accounts.set(row.id, { userId: row.claimed_by_user_id, email: row.email });
      }
    }
  }
  return accounts;
}
