import { ConflictException } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { databaseFailed } from '../../common/database-failed';

/**
 * The refusal of a delete of a Fighter whom a forfeit names (ruling 1051). A forfeit stays in the
 * results, so neither delete can take her out: a withdrawal can.
 */
export const registrationInForfeit = () =>
  new ConflictException({
    code: 'registration_in_forfeit',
    message:
      'This fighter is named in a forfeit in this tournament, which stays in the results. Withdraw them instead.',
  });

/**
 * Refuses the delete of a Registration that a forfeit names, as the one who forfeited or the
 * winner. A no-show replaced by a reserve is no longer in the bout, but her forfeit names her
 * (0032, 0295), and its key refuses the delete at its commit (RESTRICT, deferred in 0237). The
 * one owner of that read, for both deletes (the plain one and "Unassign from"); each asks it
 * before it deletes anything.
 */
export async function assertNotInForfeit(
  db: SupabaseClient,
  registrationId: string,
): Promise<void> {
  const { data, error } = await db
    .from('match_forfeits')
    .select('id')
    .or(
      `forfeiting_registration_id.eq.${registrationId},winner_registration_id.eq.${registrationId}`,
    )
    .limit(1);
  if (error) throw databaseFailed('the read of match_forfeits', error);
  if ((data ?? []).length > 0) throw registrationInForfeit();
}
