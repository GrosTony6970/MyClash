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
 * reserve and has no closed record.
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
