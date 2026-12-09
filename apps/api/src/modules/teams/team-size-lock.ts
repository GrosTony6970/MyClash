import type { SupabaseClient } from '@supabase/supabase-js';
import { databaseFailed } from '../../common/database-failed';
import { FOUGHT_STATUSES } from '../matches/fought-match';

/**
 * Whether a bout naming the team has started: running, paused or completed
 * (`FOUGHT_STATUSES`). A scheduled bout has not; a voided one counts for nothing, whether it ran
 * or not.
 *
 * The one owner of "the team's size is locked" (slice 7a, Call 36): the members write refuses a
 * size change with it (`team_size_locked`), and the Teams list reads it to say whether a `size`
 * finding may be accepted.
 */
export async function isTeamSizeLocked(db: SupabaseClient, teamId: string): Promise<boolean> {
  const { data, error } = await db
    .from('matches')
    .select('id')
    .or(`red_team_id.eq.${teamId},blue_team_id.eq.${teamId}`)
    .in('status', [...FOUGHT_STATUSES])
    .limit(1);
  if (error) throw databaseFailed('the read of matches', error);
  return (data ?? []).length > 0;
}
