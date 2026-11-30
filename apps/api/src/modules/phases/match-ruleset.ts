import type { SupabaseClient } from '@supabase/supabase-js';
import { databaseReason, logReason, OwnWordsError } from '../../common/log-reason';

/**
 * The rules stamped onto every generated `matches` row: the copy of its Tournament's rules it is
 * scored by (`match_rules_id`, migration 0229). The copy is the only place a bout's rules live: its
 * engine pair and content hash, its settings, its card rules (0232).
 *
 * Match generation used to hardcode `TF_v1`/`1.0.0` at every insert site,
 * so non-TF tournaments (Generic_PointsCap, org custom formulas) had their
 * matches SCORED with the wrong engine while standings were computed from
 * the tournament's real ruleset — two engines for the same data.
 */
export interface MatchRulesetStamp {
  /** The copy of the Tournament's rules of now the bout points at; frozen from its start. */
  match_rules_id: string;
}

/** `stamp_match_rules` raises this when the Tournament is gone (0229). */
const NO_TOURNAMENT = 'P0002';

/**
 * The copy of a Tournament's rules of now, made or found by the database's one writer of the
 * copies (`stamp_match_rules`, 0229), which also points the Tournament's bouts not started at it.
 * The stamp refuses a Tournament with no engine pair (it is checked when it is set,
 * `usableRulesetVersion`): never a reason to stamp TF_v1, an engine nobody chose.
 *
 * A POST call, never `{ get: true }`: the stamp writes, and a read-only call refuses it.
 */
async function stampOf(supabase: SupabaseClient, tournamentId: string): Promise<MatchRulesetStamp> {
  const { data: id, error } = await supabase.rpc('stamp_match_rules', {
    p_tournament_id: tournamentId,
  });
  // A failed call is not a Tournament with no ruleset: read as one, every bout generated was
  // stamped TF_v1, and a club formula Tournament was scored with it.
  if (error || typeof id !== 'string') {
    throw new OwnWordsError(
      `The ruleset of Tournament ${tournamentId} was not read: ${error ? databaseReason(error) : 'no copy'}`,
    );
  }
  return { match_rules_id: id };
}

/** The rules a bout generated in this Tournament now is stamped with. */
export async function matchRulesetForTournament(
  supabase: SupabaseClient,
  tournamentId: string,
): Promise<MatchRulesetStamp> {
  return stampOf(supabase, tournamentId);
}

/**
 * The bouts of a Tournament that have NOT started take its rules of now (operator, 2026-10-11;
 * a bout keeps everything it started under, 2026-10-17). A bout that started, or is finished,
 * keeps the copy it was fought under.
 *
 * Every door that changes a Tournament's rules calls this after its write. It can be called
 * again: the database writes no bout that already holds the copy, so a save that changes nothing
 * for the bouts writes none of them (each write is a change notice, and a new `updated_at` a
 * league reads as "results changed").
 *
 * The race is a bout that starts while this runs. "Not started" is asked in the database's own
 * write (`status = 'scheduled'`), so a bout the SERVER has as started is never moved. A bout
 * started on a tablet with no network is still `scheduled` here: it is moved, and its Start, when
 * it arrives, puts it back on the copy the tablet showed (`startCopyOf`, ruling "Offline rules").
 * A Tournament gone
 * meanwhile has no bouts to move; any other failure is an error.
 */
export async function restampUnstartedMatches(
  supabase: SupabaseClient,
  tournamentId: string,
): Promise<void> {
  const { error } = await supabase.rpc('stamp_match_rules', { p_tournament_id: tournamentId });
  if (error && error.code !== NO_TOURNAMENT) {
    throw new OwnWordsError(
      `The bouts of ${tournamentId} did not take its ruleset: ${databaseReason(error)}`,
    );
  }
}

/**
 * After a door wrote new bouts: they take the ruleset in force now (operator, 2026-10-16, R3).
 *
 * A door reads its stamp, then writes its bouts. A change of the Tournament's rules between the
 * two re-stamps the bouts not started, and the new ones are not there yet: they kept the old
 * ruleset. Asked again after the write, either this re-stamp or the change's own runs after both
 * writes, so no new bout keeps the old one. Best effort: the bouts are written, and a re-stamp
 * that fails is logged, never thrown.
 *
 * A door that puts a bout back to "not started" (a reset, a bracket revert, a forfeit taken back)
 * has the same race: it reads the copy of now, then writes it. A change between the two re-stamps
 * the bouts not started while this one is still finished, so it lands on the older copy. It asks
 * again by the bout (`matchId`) after its write.
 */
export async function restampAfterInsert(
  supabase: SupabaseClient,
  where: { tournamentId: string } | { phaseId: string } | { matchId: string },
  logger: { warn: (message: string) => void },
): Promise<void> {
  try {
    await restampUnstartedMatches(supabase, await tournamentIdOf(supabase, where));
  } catch (err) {
    logger.warn(`New bouts were not re-stamped with the ruleset in force: ${logReason(err)}`);
  }
}

async function tournamentIdOf(
  supabase: SupabaseClient,
  where: { tournamentId: string } | { phaseId: string } | { matchId: string },
): Promise<string> {
  if ('tournamentId' in where) return where.tournamentId;
  if ('matchId' in where) return tournamentOfBout(supabase, where.matchId);
  const { data, error } = await supabase
    .from('phases')
    .select('tournament_id')
    .eq('id', where.phaseId)
    .maybeSingle();
  if (error)
    throw new OwnWordsError(`Phase ${where.phaseId} was not read: ${databaseReason(error)}`);
  if (!data) throw new OwnWordsError(`Phase ${where.phaseId} was not found`);
  return (data as { tournament_id: string }).tournament_id;
}

/**
 * The rules a bout takes when it goes BACK to "not started" (a reset, a bracket revert, a forfeit
 * taken back): its Tournament's of now. Without it a bout finished before a re-pin, then reset,
 * was fought again under the old ruleset. The stamp also points the Tournament's other bouts not
 * started at the same copy, which they hold already or should: harmless before a refusal.
 *
 * Read before the door writes anything. A read that fails is an error.
 */
export async function matchRulesetForBout(
  supabase: SupabaseClient,
  matchId: string,
): Promise<MatchRulesetStamp> {
  return stampOf(supabase, await tournamentOfBout(supabase, matchId));
}

/** The Tournament a bout is in, through its phase. A read that fails is an error. */
export async function tournamentOfBout(supabase: SupabaseClient, matchId: string): Promise<string> {
  const { data, error } = await supabase
    .from('matches')
    .select('phases(tournament_id)')
    .eq('id', matchId)
    .maybeSingle();
  if (error) {
    throw new OwnWordsError(
      `The ruleset of bout ${matchId} was not read: ${databaseReason(error)}`,
    );
  }
  const phase = (data as { phases?: unknown } | null)?.phases;
  const tournamentId = (
    (Array.isArray(phase) ? phase[0] : phase) as { tournament_id?: unknown } | null
  )?.tournament_id;
  if (typeof tournamentId !== 'string') {
    throw new OwnWordsError(`The ruleset of bout ${matchId} was not read: no Tournament`);
  }
  return tournamentId;
}

/** Same, for a bout generated in this phase. */
export async function matchRulesetForPhase(
  supabase: SupabaseClient,
  phaseId: string,
): Promise<MatchRulesetStamp> {
  const { data, error } = await supabase
    .from('phases')
    .select('tournament_id')
    .eq('id', phaseId)
    .maybeSingle();
  if (error) {
    throw new OwnWordsError(
      `The ruleset of phase ${phaseId} was not read: ${databaseReason(error)}`,
    );
  }
  const tournamentId = (data as { tournament_id?: unknown } | null)?.tournament_id;
  if (typeof tournamentId !== 'string') {
    throw new OwnWordsError(`The ruleset of phase ${phaseId} was not read: no Tournament`);
  }
  return stampOf(supabase, tournamentId);
}
