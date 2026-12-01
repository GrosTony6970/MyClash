import type { SupabaseClient } from '@supabase/supabase-js';
import { inListChunks } from '../../common/postgrest-in-list';
import { IN_PLAY } from '../matches/start-count';
import { databaseFailed } from '../../common/database-failed';

/** What the running bouts' read asks: enough to name a bout and to know its two teams. */
export const RUNNING_BOUT_SELECT = 'id, match_number_label, status, red_team_id, blue_team_id';

/** A bout of a team that is running or paused now. */
export interface RunningTeamBout {
  id: string;
  match_number_label: string | null;
  status: string;
  red_team_id: string | null;
  blue_team_id: string | null;
}

/**
 * The bouts of any of these teams that are running now: `running` or `paused` (`IN_PLAY`), as red
 * or as blue (slice 1c-2a, call 5). While one is, the team's members do not change (design call
 * 10: "while one of its Matches is running"); between Matches they may. The one owner of this
 * question: the members write asks it, and so does a Person's delete report (ruling 1107), which
 * names each bout that blocks the force delete.
 *
 * THE RACE, named: the answer can lose to a Start a moment later. Start does not lock the team.
 * No pad names a member's row yet (slice 2b makes it). One that then holds the members of before will
 * name a retired row of the team, which a stamp takes (ruling 1183). Referee rule 8 reads them again
 * at each assignment.
 */
export async function runningTeamBouts(
  db: SupabaseClient,
  teamIds: readonly string[],
): Promise<RunningTeamBout[]> {
  // A bout of two of these teams, in two pieces, is read twice: kept once.
  const bouts = new Map<string, RunningTeamBout>();
  for (const piece of inListChunks([...new Set(teamIds)])) {
    const list = `(${piece.join(',')})`;
    const { data, error } = await db
      .from('matches')
      .select(RUNNING_BOUT_SELECT)
      .or(`red_team_id.in.${list},blue_team_id.in.${list}`)
      .in('status', [...IN_PLAY]);
    if (error) throw databaseFailed('the read of matches', error);
    for (const bout of (data ?? []) as RunningTeamBout[]) bouts.set(bout.id, bout);
  }
  return [...bouts.values()];
}
