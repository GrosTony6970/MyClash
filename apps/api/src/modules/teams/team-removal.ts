import type { SupabaseClient } from '@supabase/supabase-js';
import { databaseFailed, pagedReadOrFault } from '../../common/database-failed';
import { teamInBouts } from './team-refusals';
import { teamRostersOf, type RosterMember } from './team-roster-read';

/** What the delete of a team takes with it: its people leave it, and it leaves its Pools. */
export interface RemovalCheck {
  members: Array<Pick<RosterMember, 'personId' | 'name'>>;
  /** The Pools it holds a seat in, by name: a team in a Pool with no bout leaves it (0282). */
  pools: string[];
}

/**
 * Refused while any bout names the team, in any status (its key refuses the delete at commit), or a
 * bracket slot holds it. A slot's key is `ON DELETE SET NULL` (0282) and a bye slot has no bout,
 * so without the slot read the team would leave the bracket with no word (call 15).
 *
 * THE RACE, accepted: the slot read and the delete are two statements. A populate or a slot
 * override that runs between them places the team after the read said "no slot". The delete
 * then succeeds, and the slot's `ON DELETE SET NULL` empties that side with no word. A bout
 * does not have this gap: its key refuses the delete at commit (`teamDeleteRefusal`). Accepted
 * because the window is two round trips wide (an organiser's delete against an organiser's
 * populate or override, or the auto-populate after the last Pool bout), and a Fighter's delete
 * has the same shape: it reads, then deletes, and its slot key nulls out too
 * (`assignments.service.ts`, `forceDeleteRegistration`). The emptied side shows on the bracket,
 * and a reseed or a slot override fills it again.
 */
export async function assertInNoBoutOrSlot(db: SupabaseClient, teamId: string): Promise<void> {
  const bouts = await db
    .from('matches')
    .select('id')
    .or(`red_team_id.eq.${teamId},blue_team_id.eq.${teamId}`)
    .limit(1);
  if (bouts.error) throw databaseFailed('the read of matches', bouts.error);
  if ((bouts.data ?? []).length > 0) throw teamInBouts();

  const slots = await db
    .from('bracket_slots')
    .select('id')
    .or(`team_a_id.eq.${teamId},team_b_id.eq.${teamId}`)
    .limit(1);
  if (slots.error) throw databaseFailed('the read of bracket_slots', slots.error);
  if ((slots.data ?? []).length > 0) throw teamInBouts();
}

/** Who is on the team and which Pools it leaves, for the words of its delete. */
export async function removalCheckOf(db: SupabaseClient, teamId: string): Promise<RemovalCheck> {
  const [rosters, seats] = await Promise.all([
    pagedReadOrFault('a paged read of the team rosters', () =>
      teamRostersOf(db, { teamIds: [teamId] }),
    ),
    db.from('pool_members').select('pools(name)').eq('team_id', teamId),
  ]);
  if (seats.error) throw databaseFailed('the read of pool_members', seats.error);
  type Named = { name: string };
  const pools = ((seats.data ?? []) as Array<{ pools: Named | Named[] | null }>).flatMap(
    (seat) => seat.pools ?? [],
  );
  return {
    members: (rosters[0]?.members ?? []).map(({ personId, name }) => ({ personId, name })),
    pools: pools.map((pool) => pool.name).sort((a, b) => a.localeCompare(b)),
  };
}
