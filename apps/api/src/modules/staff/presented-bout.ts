/**
 * The bout presented on a piste, for the piste's TV (ruling 1840): the TV goes to it, also when
 * another bout is planned before it. A read of its own, because the board's stops at eight bouts, and
 * the staff app's piste list asks that one too.
 *
 * One presentation on a piste at a time is the database's rule (0358). A bout moved to this piste can
 * still leave two: the one planned first is shown.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { onlyPublicTournaments } from '../../common/auth/competition-visibility';
import { databaseFailed } from '../../common/database-failed';
import { presentableBoutOf, presentableInputOf } from '../presentation/presentable-bout';
import { liceMatchSelect } from './lice-matches';

/** The piste list's row, with what says whether the bout can be presented. */
export const PRESENTED_MATCH_SELECT =
  'red_team_id,blue_team_id,' +
  liceMatchSelect({ tournament: ',presentation_from', slot: ',position' });

export async function presentedBoutOnLice(
  db: SupabaseClient,
  liceId: string,
  publicOnly: boolean,
): Promise<Record<string, unknown> | null> {
  const onLice = db.from('matches').select(PRESENTED_MATCH_SELECT).eq('lice_id', liceId);
  const { data, error } = await (publicOnly ? onlyPublicTournaments(onLice) : onLice)
    .eq('status', 'scheduled')
    .not('presentation_step', 'is', null)
    .order('scheduled_at', { ascending: true, nullsFirst: false })
    .limit(1);
  if (error) throw databaseFailed('the read of matches', error);
  const [row] = (data ?? []) as unknown as Array<Record<string, unknown>>;
  return row && presentableBoutOf(presentableInputOf(row)).presentable ? row : null;
}
