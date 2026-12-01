import { databaseFailed } from '../../common/database-failed';
import type { SupabaseService } from '../supabase/supabase.service';
import { isTeamRecord } from './forfeit-side';
import { isSideOfBout, sideKindsOf } from './named-side';

/**
 * A forfeit a reserve closed (0295, ruling 1215): a no-show's bracket bout was given to a reserve,
 * who fights it. The record is not the live record of its bout any more, so it holds no result,
 * blocks no forfeit and repairs nothing. It is not voided: it stays a cause of its Fighter's status
 * (a disqualification, "disqualify after N"), and its take-back settles the Fighter and leaves the
 * bout alone.
 *
 * A reader of "the live record of a bout" asks both `voided_at` and `replaced_at`. A reader of a
 * Fighter's forfeits asks `voided_at` alone. A Pool or Swiss bout feeds no slot, so it takes no
 * reserve. It can have a closed record all the same: a Swiss pairing changed by hand under a send
 * cut short leaves a record whose Fighter is not on the bout, and the next press closes it. So its
 * standings ask both too. The delete of a Swiss round (`swiss_delete_last_round`) asks `voided_at`
 * alone on purpose: the round would take the cause with it.
 *
 * A close that failed leaves a live record whose Fighter left the bout (`leftItsBout`). Where an
 * organiser meets it, it is read as closed: the Match page, its Void, a Reset or a Reopen, the undo
 * of its card, the HEMA Ratings file. The next press on the bout, the resend of its card or its Void closes it.
 */

type Client = SupabaseService['service'];
type Row = Record<string, unknown>;

export const isReplaced = (record: Row): boolean => record['replaced_at'] != null;

/** The records of a bout that are not voided: its live one, and those a reserve closed. */
export interface StandingRecords {
  live: Row | null;
  replaced: Row[];
}

/** Read before any write. Read as none, a blip took a resend for a new forfeit. */
export async function standingRecords(db: Client, matchId: string): Promise<StandingRecords> {
  const { data, error } = await db
    .from('match_forfeits')
    .select('*')
    .eq('match_id', matchId)
    .is('voided_at', null)
    .order('created_at', { ascending: true });
  if (error) throw databaseFailed('the read of match_forfeits', error);
  const rows = (data ?? []) as Row[];
  return {
    // One at most (`match_forfeits_one_active_per_match`).
    live: rows.find((row) => !isReplaced(row)) ?? null,
    replaced: rows.filter(isReplaced),
  };
}

/** A Fighter's record on a bout they are no side of any more. */
export const leftItsBout = (record: Row, match: Row): boolean =>
  !isTeamRecord(record) &&
  !isSideOfBout(sideKindsOf(match), {
    kind: 'registration',
    id: record['forfeiting_registration_id'] as string,
  });

/** The bout of a record, read with the record: `hasLeftItsBout` reads it. */
export const SIDES_OF_ITS_BOUT =
  'matches(red_registration_id, red_team_id, blue_registration_id, blue_team_id)';

/** `leftItsBout`, of a record read with `SIDES_OF_ITS_BOUT`. */
export const hasLeftItsBout = (record: Row): boolean => {
  const bout = record['matches'] as Row | null | undefined;
  return bout != null && leftItsBout(record, bout);
};

/** A record as its close leaves it. A close that failed wrote no time: that of its last write. */
export const asClosed = (record: Row): Row => ({
  ...record,
  replaced_at: record['replaced_at'] ?? record['updated_at'],
});

/** Close a record: `reserveId` is null when the reserve is not known (its own seat's write failed). */
export async function closeReplaced(
  db: Client,
  forfeitId: string,
  reserveId: string | null,
): Promise<{ code?: string } | null> {
  const now = new Date().toISOString();
  const { error } = await db
    .from('match_forfeits')
    .update({
      replaced_at: now,
      updated_at: now,
      ...(reserveId === null ? {} : { replacement_registration_id: reserveId }),
    })
    .eq('id', forfeitId);
  return error;
}

/** The Fighters a reserve replaced in this Tournament: none of them is a reserve. */
export async function replacedFighters(db: Client, tournamentId: string) {
  const { data, error } = await db
    .from('match_forfeits')
    .select('forfeiting_registration_id')
    .eq('tournament_id', tournamentId)
    .is('voided_at', null)
    .not('replaced_at', 'is', null);
  return {
    ids: ((data ?? []) as Row[]).map((row) => row['forfeiting_registration_id'] as string),
    error,
  };
}
