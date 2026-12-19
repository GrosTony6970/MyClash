/**
 * piste-bouts.ts — what a piste holds that its delete would reach (slice S4; ruling 1057 choices 3
 * and 4, review M1, B1). Marie deletes Piste 3: a bout fought there must keep its piste, so the
 * delete is refused; a bout not fought yet only loses its piste (`matches.lice_id` is ON DELETE
 * SET NULL), and a scoring login loses it (`event_staff_lice_assignments` is ON DELETE CASCADE).
 *
 * Two more rows follow the delete and are not counted (ruling 1057, review m4): a referee duty of
 * the piste's own scope goes with it (`referee_assignments.lice_id`, ON DELETE CASCADE, migration
 * 0179), but no code writes one now; and a scoring tablet's check-in report loses its piste
 * (`scoring_device_sync_reports.lice_id`, ON DELETE SET NULL, migration 0279), history that names
 * no one's work.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { databaseFailed } from '../../common/database-failed';
import { FOUGHT_STATUSES } from '../matches/fought-match';

/** The refusal of a piste where a bout has been fought: its code, and words with no id. */
export const FOUGHT_PISTE = {
  code: 'lice_has_started_bouts',
  message:
    'A bout has been fought on this piste: it cannot be deleted, because its results name it.',
} as const;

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

/** What deleting a piste reaches: whether a bout there was fought, and what loses the piste. */
export interface PisteReach {
  fought: boolean;
  /** Its bouts neither voided nor fought: each loses its piste. */
  bouts: number;
  /** The scoring logins given this piste: each loses it. */
  staffLogins: number;
}

/**
 * The one read of a piste's reach, that Claude's delete draft stores when it is drafted and Apply
 * reads again: any count changed since refuses as "changed since shown".
 */
export async function pisteReach(db: SupabaseClient, liceId: string): Promise<PisteReach> {
  const fought = await hasFoughtBout(db, liceId);
  const bouts = await db
    .from('matches')
    .select('id', { count: 'exact', head: true })
    .eq('lice_id', liceId)
    .is('started_at', null)
    .not('status', 'in', `(${[...FOUGHT_STATUSES, 'voided'].join(',')})`);
  if (bouts.error) throw databaseFailed('the read of matches', bouts.error);
  const logins = await db
    .from('event_staff_lice_assignments')
    .select('id', { count: 'exact', head: true })
    .eq('lice_id', liceId);
  if (logins.error) throw databaseFailed('the read of event_staff_lice_assignments', logins.error);
  return { fought, bouts: bouts.count ?? 0, staffLogins: logins.count ?? 0 };
}
