/**
 * tournament-delete-rules.ts — when a Tournament may be deleted: the ONE predicate of the
 * Tournament's own Delete (`EventsService.deleteTournament`), which Claude's delete draft asks
 * before its draft and before its Apply (slice S5; ruling 1059.6, review M3). A plain function on
 * the client, not a service method, so the draft engine asks it with no write.
 *
 * Two rules, asked in this order: a Tournament past planning (running, completed or archived) is
 * not deleted, and neither is one where a bout has left `scheduled`. The owner refuses each with a
 * 403 that names its rule by `code`, so a caller tells it from the admin bar's 403.
 */
import { ForbiddenException } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';

/** The rule a Tournament's delete is refused by. */
export type TournamentDeleteRule = 'tournament_started' | 'tournament_has_results';

/**
 * The statuses a Tournament is deleted from: the ONE list. The rule refuses any other status as
 * past planning, and the owner's delete is conditional on this list, so no status can pass the
 * rule and then match no row.
 */
export const PLANNING_STATUSES: readonly string[] = ['draft', 'published'] as const;

/** The owner's words of each rule; the Tournaments page shows them. */
const OWNER_WORDS: Record<TournamentDeleteRule, string> = {
  tournament_started:
    'This tournament has progressed past the planning phase. Submit a deletion request.',
  tournament_has_results: 'This tournament has scored matches. Submit a deletion request.',
};

/** The owner's 403 of a rule, which names it by `code`: never read as the admin bar's. */
export const tournamentDeleteForbidden = (rule: TournamentDeleteRule): ForbiddenException =>
  new ForbiddenException({ code: rule, message: OWNER_WORDS[rule] });

/**
 * Whether a bout of these Tournaments has left `scheduled`, i.e. has a recorded result.
 * Generated-but-unplayed schedules (all `scheduled`) are safe to tear down — that's the common
 * "delete my test event" case. A voided bout counts: one fought, then voided, still holds its
 * exchanges and its cards (the rules lock asks the same question of one Tournament,
 * `tournamentClockOf`). A failed read throws: read as "no result", the delete took the results
 * with it.
 */
export async function hasRecordedResults(
  db: SupabaseClient,
  tournamentIds: string[],
): Promise<boolean> {
  if (tournamentIds.length === 0) return false;
  const { data: phases, error: phasesError } = await db
    .from('phases')
    .select('id')
    .in('tournament_id', tournamentIds);
  if (phasesError)
    throw new Error(`The phases were not read before a delete: ${phasesError.message}`);
  const phaseIds = ((phases ?? []) as Array<{ id: string }>).map((p) => p.id);
  if (phaseIds.length === 0) return false;
  const { count, error } = await db
    .from('matches')
    .select('id', { count: 'exact', head: true })
    .in('phase_id', phaseIds)
    .neq('status', 'scheduled');
  if (error) throw new Error(`The bouts were not counted before a delete: ${error.message}`);
  return (count ?? 0) > 0;
}

/** The rule that refuses the delete of the Tournament as read now; null: it may be deleted. */
export async function tournamentDeleteRefusal(
  db: SupabaseClient,
  tournament: { id: string; status: string },
): Promise<TournamentDeleteRule | null> {
  if (!PLANNING_STATUSES.includes(tournament.status)) return 'tournament_started';
  return (await hasRecordedResults(db, [tournament.id])) ? 'tournament_has_results' : null;
}
