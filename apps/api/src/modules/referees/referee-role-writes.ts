/**
 * referee-role-writes.ts — the one call of `write_referee_role` (migration 0336), and what each word
 * it answers means to a door.
 *
 * The function holds the Event's duties lock and reads the board's lock and the bouts' status itself,
 * so a duty confirmed or a bout started since the door judged is refused in the write, not only in the
 * read before it. An answer that is not one of its words throws: a write is never read as done
 * because nobody knew what it said.
 */
import { ConflictException } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { StoredRefereeReason } from '@myclash/rulesets/scheduling/referee-checker';
import { databaseFailed } from '../../common/database-failed';
import { refereeBoardLocked } from './referee-lock';

export interface RefereeRoleWrite {
  eventId: string;
  role: string;
  /** The Pool of a Pool-wide write; null for bouts written on their own. */
  poolId: string | null;
  matchIds: readonly string[];
  /** Who takes the role; null clears it. */
  personId: string | null;
  /** Who gives it up: null for every holder; a list for those people only, the others stay. */
  replaces: readonly string[] | null;
  /** The Discouraged reasons confirmed over. */
  stored: readonly StoredRefereeReason[];
}

/** Every bout asked about has started: it keeps the referee it had (ruling 1068). */
export function refereeDutyStarted(): ConflictException {
  return new ConflictException({
    code: 'referee_duty_started',
    message: 'Every bout asked about has started: each keeps the referee it had.',
  });
}

/** A bout of the Pool started, or left the Pool, between the check and the write. */
export function refereePoolChanged(): ConflictException {
  return new ConflictException({
    code: 'referee_pool_changed',
    message: 'The bouts of this Pool changed meanwhile. Nothing was written: try again.',
  });
}

export async function writeRefereeRole(
  db: Pick<SupabaseClient, 'rpc'>,
  write: RefereeRoleWrite,
): Promise<void> {
  const { data, error } = await db.rpc('write_referee_role', {
    p_event_id: write.eventId,
    p_role: write.role,
    p_pool_id: write.poolId,
    p_match_ids: write.matchIds,
    p_person_id: write.personId,
    p_replaced_person_ids: write.replaces,
    p_conflicts: write.stored,
  });
  if (error) throw databaseFailed('the call of write_referee_role', error);
  if (data === 'done') return;
  if (data === 'locked') throw refereeBoardLocked();
  if (data === 'changed') throw refereePoolChanged();
  throw new Error(`write_referee_role answered an unknown word: ${JSON.stringify(data)}`);
}
