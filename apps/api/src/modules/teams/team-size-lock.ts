import type { SupabaseClient } from '@supabase/supabase-js';
import { databaseFailed } from '../../common/database-failed';
import type { forfeitEndReason } from '../matches/forfeit-end-reason';
import { FOUGHT_STATUSES } from '../matches/fought-match';

/**
 * What `matches.end_reason` says of a forfeit: nobody fought, unless the Match had started. An
 * `override` is a forfeit record too, but it holds the result of a Match that was fought, put by hand:
 * so not `endedByForfeitRecord`, which counts it.
 */
const FORFEIT_REASONS = ['forfeit', 'black_card'] as const satisfies readonly ReturnType<
  typeof forfeitEndReason
>[];

/**
 * Of the Matches in `FOUGHT_STATUSES`, those that were fought: running or paused; or completed, and
 * started, or ended by anything but a forfeit. A Match scored by hand has no start, so its end reason
 * decides. No end reason is asked for by name: over a null, `not.in` is not true, and the Match would
 * be left out.
 */
const FOUGHT = [
  'status.neq.completed',
  'started_at.not.is.null',
  'end_reason.is.null',
  `end_reason.not.in.(${FORFEIT_REASONS.join(',')})`,
].join(',');

/**
 * Whether a Match naming the team was fought: running, paused, or completed (`FOUGHT`). A scheduled
 * one was not; nor was one forfeited before any Start, so a team going home does not lock the size of
 * its opponents. A voided one counts for nothing, whether it ran or not.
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
    .or(FOUGHT)
    .limit(1);
  if (error) throw databaseFailed('the read of matches', error);
  return (data ?? []).length > 0;
}
