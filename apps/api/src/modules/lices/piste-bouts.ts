/**
 * piste-bouts.ts — what a piste holds that its delete would reach (slice S4; ruling 1057 choice 3,
 * review M1). Marie deletes Piste 3: a bout fought there must keep its piste, so the delete is
 * refused; a bout not fought yet only loses its piste (`matches.lice_id` is ON DELETE SET NULL).
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { databaseFailed } from '../../common/database-failed';
import { FOUGHT_STATUSES } from '../matches/fought-match';

/**
 * A fought bout, as `fought-match.ts` says it (`hasBeenFought`): `started_at` set, or a status in
 * `FOUGHT_STATUSES`. A voided bout is left out before (the rule's precondition): it blocks nothing.
 */
const FOUGHT = `started_at.not.is.null,status.in.(${FOUGHT_STATUSES.join(',')})`;

/** Whether a bout on the piste has been fought: one row at most is read. */
export async function hasFoughtBout(db: SupabaseClient, liceId: string): Promise<boolean> {
  const { data, error } = await db
    .from('matches')
    .select('id')
    .eq('lice_id', liceId)
    .neq('status', 'voided')
    .or(FOUGHT)
    .limit(1);
  if (error) throw databaseFailed('the read of matches', error);
  return (data ?? []).length > 0;
}
