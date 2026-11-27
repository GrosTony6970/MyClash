import { BadRequestException } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { inListChunks } from '../../common/postgrest-in-list';
import { IN_PLAY } from '../matches/start-count';

/**
 * Whether a bout of any of these teams is running now: `running` or `paused` (`IN_PLAY`), as red
 * or as blue (slice 1c-2a, call 5). While one is, the team's members do not change (design call
 * 10: "while one of its Matches is running"); between Matches they may. The one owner of this
 * question: the members write asks it, and so does a Person's force delete (ruling 1107).
 *
 * THE RACE, named: the answer can lose to a Start a moment later. Start does not lock the team.
 * In slice 1c-2a nothing reads the members during a bout except referee rule 8, which reads them
 * again at each assignment.
 */
export async function teamBoutRunning(
  db: SupabaseClient,
  teamIds: readonly string[],
): Promise<boolean> {
  for (const piece of inListChunks([...new Set(teamIds)])) {
    const list = `(${piece.join(',')})`;
    const { data, error } = await db
      .from('matches')
      .select('id')
      .or(`red_team_id.in.${list},blue_team_id.in.${list}`)
      .in('status', [...IN_PLAY])
      .limit(1);
    if (error) throw new BadRequestException(error.message);
    if ((data ?? []).length > 0) return true;
  }
  return false;
}
