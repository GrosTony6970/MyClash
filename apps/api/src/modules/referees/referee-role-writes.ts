/**
 * referee-role-writes.ts — the one call of `write_referee_role` and of `take_off_referees` (migration
 * 0336), and what each word they answer means to a door.
 *
 * Both hold the Event's duties lock and read the board's lock and the bouts' status themselves,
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
  /**
   * Every bout must still wait: a write about a unit, a Swiss round as much as a Pool (ruling 1068).
   * False for one bout written on its own, which may be corrected once fought.
   */
  waitingOnly: boolean;
  /** Who takes the role; null clears it. */
  personId: string | null;
  /** Who gives it up: null for every holder; a list for those people only, the others stay. */
  replaces: readonly string[] | null;
  /** The other roles of the place, which the people of `replaces` leave too on these bouts. */
  otherRoles?: readonly string[];
  /**
   * Every duty read on the unit: one on the bouts written that is not among them, in `role` or
   * `otherRoles`, came since and refuses the write. Null: whoever came is written over or beside.
   */
  seenRowIds?: readonly string[] | null;
  /** The Discouraged reasons confirmed over. */
  stored: readonly StoredRefereeReason[];
}

/** Every bout asked about has started: its referee, or its empty place, stays (ruling 1068). */
export function refereeDutyStarted(): ConflictException {
  return new ConflictException({
    code: 'referee_duty_started',
    message: 'Every bout asked about has started: its referee does not change here.',
  });
}

/** A Swiss round whose every bout is voided: there is nothing to referee. */
export function refereeNoBout(): ConflictException {
  return new ConflictException({
    code: 'referee_no_bout',
    message: 'Every bout asked about is voided: there is no bout to referee.',
  });
}

/** She referees one of these bouts in this role already, in another place of the unit. */
export function refereeInOtherPlace(): ConflictException {
  return new ConflictException({
    code: 'referee_in_other_place',
    message: 'This referee already holds this role on at least one of these bouts.',
  });
}

/** A bout started, was voided or left its Pool between the check and the write. */
export function refereePoolChanged(): ConflictException {
  return new ConflictException({
    code: 'referee_pool_changed',
    message: 'The bouts or their referees changed meanwhile. Nothing was written: try again.',
  });
}

export async function writeRefereeRole(
  db: Pick<SupabaseClient, 'rpc'>,
  write: RefereeRoleWrite,
): Promise<void> {
  const { data, error } = await db.rpc('write_referee_role', {
    p_event_id: write.eventId,
    p_role: write.role,
    p_other_roles: write.otherRoles ?? [],
    p_pool_id: write.poolId,
    p_match_ids: write.matchIds,
    p_waiting_only: write.waitingOnly,
    p_person_id: write.personId,
    p_replaced_person_ids: write.replaces,
    p_seen_row_ids: write.seenRowIds ?? null,
    p_conflicts: write.stored,
  });
  if (error) throw databaseFailed('the call of write_referee_role', error);
  if (data === 'done') return;
  if (data === 'locked') throw refereeBoardLocked();
  if (data === 'changed') throw refereePoolChanged();
  throw new Error(`write_referee_role answered an unknown word: ${JSON.stringify(data)}`);
}

/** What a take-off did: how many duty rows went, and how many stay on a bout that has started. */
export interface TakenOff {
  deleted: number;
  stayed: number;
}

/**
 * Takes duties off by row; a bout that has started keeps its referee (ruling 1068), so a Pool half
 * fought keeps him on its fought bouts. A row that is already gone counts as nothing.
 */
export async function takeOffReferees(
  db: Pick<SupabaseClient, 'rpc'>,
  eventId: string,
  rowIds: readonly string[],
): Promise<TakenOff> {
  if (rowIds.length === 0) return { deleted: 0, stayed: 0 };
  const { data, error } = await db.rpc('take_off_referees', {
    p_event_id: eventId,
    p_row_ids: rowIds,
  });
  if (error) throw databaseFailed('the call of take_off_referees', error);
  const { said, gone, stayed } = (data ?? {}) as {
    said?: unknown;
    gone?: unknown;
    stayed?: unknown;
  };
  if (said === 'locked') throw refereeBoardLocked();
  if (said === 'done' && typeof gone === 'number' && typeof stayed === 'number') {
    return { deleted: gone, stayed };
  }
  throw new Error(`take_off_referees answered an unknown word: ${JSON.stringify(data)}`);
}
