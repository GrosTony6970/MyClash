import type { SupabaseClient } from '@supabase/supabase-js';
import { databaseFailed } from '../../common/database-failed';
import { refuseUndrawnRound } from '../phases/pool-rounds/round-locks';
import { sidesOf } from './bout-sides';

/**
 * Refuses to void a Pool bout with nobody in it (409 `round_not_drawn`). Only a round prepared and
 * not drawn has one, and the draw writes its names into the bouts as they stand
 * (`write_pool_round`): two Fighters would get a bout already voided. A bracket bout with an empty
 * side is voided as before.
 *
 * THE RACE: a draw that lands after this read names the bout. The refusal is then late by one call,
 * and the next one voids it. The other way round nothing is wrong: a named bout never loses its names.
 */
export async function assertVoidable(db: SupabaseClient, matchId: string): Promise<void> {
  const { data, error } = await db
    .from('matches')
    .select('pool_id, red_registration_id, blue_registration_id, red_team_id, blue_team_id')
    .eq('id', matchId)
    .maybeSingle();
  if (error) throw databaseFailed('the read of matches', error);
  const bout = data as Record<string, unknown> | null;
  // No such bout: the write answers it.
  if (bout === null || (bout['pool_id'] ?? null) === null) return;
  const { red, blue } = sidesOf(bout);
  refuseUndrawnRound(red !== null || blue !== null);
}
