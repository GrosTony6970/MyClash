import { ConflictException, NotFoundException } from '@nestjs/common';
import { PROFILE_NOT_LIVE_CODE } from '@myclash/types/profile-not-live';
import { databaseFailed } from '../../common/database-failed';
import type { SupabaseService } from '../supabase/supabase.service';
import { applyReachable } from './directory-predicate';

/**
 * A picked or an edited profile must be live when it is used (operator ruling 1272): the lists hold live
 * ones only, and one can be erased, merged away or deleted after its page was opened. An id of no
 * profile is the same answer. A failed read is no "no": it throws.
 *
 * Race, accepted: an erasure between this read and the write it guards, a matter of milliseconds.
 */
export async function isLiveProfile(
  db: SupabaseService['service'],
  profileId: string,
): Promise<boolean> {
  const { data, error } = await applyReachable(
    db.from('global_persons').select('id').eq('id', profileId),
  ).maybeSingle();
  if (error) throw databaseFailed('the read of global_persons', error);
  return data !== null;
}

/** The refusal of a pick: nothing was written, and the screen says to pick again. */
export const pickedProfileGone = (): ConflictException =>
  new ConflictException({
    code: PROFILE_NOT_LIVE_CODE,
    message: 'This profile is no longer available. Pick again.',
  });

/** The refusal of an edit: there is no such profile to write on. */
export const editedProfileGone = (): NotFoundException =>
  new NotFoundException({
    code: PROFILE_NOT_LIVE_CODE,
    message: 'This profile is no longer available.',
  });
