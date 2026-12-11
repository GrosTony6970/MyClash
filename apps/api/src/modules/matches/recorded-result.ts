import { readMatchSnapshot } from './fighter-bouts';
import { holdsResultOf, keptNoResult } from './forfeit-side';
import type { SupabaseService } from '../supabase/supabase.service';

/**
 * Whether a forfeit's bout still holds what its record produced: asked before a take-back writes
 * the state the record found over it. One owner for the organiser's Void (`MatchForfeitsService`)
 * and for the status follow that brings a side's bouts back, a Fighter's or a team's
 * (`out-bouts.ts`).
 */

type Client = SupabaseService['service'];
type Row = Record<string, unknown>;

/** What makes one result different from another. */
const RESULT_DECISION_KEYS = [
  'status',
  'winner_registration_id',
  'winner_team_id',
  'red_score',
  'blue_score',
  'end_reason',
] as const;

const differs = (bout: Row, state: Row): boolean =>
  RESULT_DECISION_KEYS.some((key) => (bout[key] ?? null) !== (state[key] ?? null));

const isInPlay = (state: Row): boolean => ['running', 'paused'].includes(String(state['status']));

/**
 * Has the bout moved off the result this record produced? Null when the bout is gone. `ended_at` is
 * NOT compared: it comes back from Postgres in another string form than the ISO value written. A
 * real fight writes its own `end_reason`, never 'forfeit' or 'black_card'.
 */
export async function recordedResultDiverged(
  db: Client,
  matchId: string,
  forfeit: Row,
): Promise<boolean | null> {
  const current = await readMatchSnapshot(db, matchId);
  if (!current) return null;
  return keptNoResult(forfeit)
    ? movedWithNoResultKept(current, forfeit)
    : differs(current, forfeit['resulting_match_state'] as Row);
}

/**
 * The same, of a record that kept no result: its send stopped before the stamp (an API restart, a
 * write that failed). The bout holds the record's result, or the state the record found. A bout in
 * play then and now is its put-back's to make, which reads the sheet again. Anything else is a bout
 * fought since, and the state the record found is a 0-0 over it.
 */
function movedWithNoResultKept(current: Row, forfeit: Row): boolean {
  if (holdsResultOf(current, forfeit)) return false;
  const found = {
    status: 'scheduled',
    red_score: 0,
    blue_score: 0,
    ...(forfeit['previous_match_state'] as Row | null),
  };
  if (isInPlay(current) && isInPlay(found)) return false;
  return differs(current, found);
}
