import type { SupabaseService } from '../supabase/supabase.service';

type Db = SupabaseService['service'];

export const ELIMINATION_PHASES = ['single_elim', 'double_elim'] as const;

export interface BracketPhase {
  id: string;
  type: string;
  config_json: { grandFinalReset?: boolean; wbRounds?: number; lbRounds?: number } | null;
}

/**
 * A bracket has its champion (ruling 892's rule 1, moved here from the completion service): it
 * exists, no bout of the Tournament is left to fight, every bracket bout fought has a winner (a
 * final lost by both fighters waits for the Event's end), and no grand-final reset is owed that is
 * not made yet. A bye has no bout row, so it neither blocks nor counts.
 *
 * `boutsLeft` is asked only once a bracket exists: it is the costlier read.
 */
export async function bracketHasChampion(
  db: Db,
  tournamentId: string,
  brackets: BracketPhase[],
  boutsLeft: () => Promise<number>,
): Promise<boolean> {
  if (brackets.length === 0) return false;
  if ((await boutsLeft()) > 0) return false;

  // A bracket bout fought with no winner (both fighters out on doubles): no champion yet. The
  // winner is a Registration or a team (0282): a bout with either winner column is decided.
  const { count, error } = await db
    .from('matches')
    .select('id, phases!inner(tournament_id, type)', { count: 'exact', head: true })
    .eq('phases.tournament_id', tournamentId)
    .in('phases.type', [...ELIMINATION_PHASES])
    .eq('status', 'completed')
    .is('winner_registration_id', null)
    .is('winner_team_id', null);
  if (error) throw new Error(`winner count failed: ${error.message}`);
  if ((count ?? 1) > 0) return false;
  if (await replayOwed(db, tournamentId)) return false;

  for (const phase of brackets) {
    if (await resetOwed(db, phase)) return false;
  }
  return true;
}

/**
 * A bracket bout voided to be fought again: 0094 keeps the voided row beside the fresh one, and
 * until the fresh one is made the slot has no live bout. That bout is neither left nor fought,
 * so without this read a voided final would read as a champion.
 */
async function replayOwed(db: Db, tournamentId: string): Promise<boolean> {
  const { data: voided, error } = await db
    .from('matches')
    .select('bracket_slot_id, phases!inner(tournament_id, type)')
    .eq('phases.tournament_id', tournamentId)
    .in('phases.type', [...ELIMINATION_PHASES])
    .eq('status', 'voided');
  if (error) throw new Error(`voided bracket bout read failed: ${error.message}`);
  const slotsOf = (rows: unknown) =>
    ((rows ?? []) as Array<{ bracket_slot_id: string | null }>).flatMap((row) =>
      row.bracket_slot_id ? [row.bracket_slot_id] : [],
    );
  const slots = [...new Set(slotsOf(voided))];
  if (slots.length === 0) return false;

  const { data: live, error: liveError } = await db
    .from('matches')
    .select('bracket_slot_id')
    .in('bracket_slot_id', slots)
    .not('status', 'eq', 'voided');
  if (liveError) throw new Error(`replayed bout read failed: ${liveError.message}`);
  const replayed = new Set(slotsOf(live));
  return slots.some((slot) => !replayed.has(slot));
}

/**
 * A double elimination's grand final won by the losers' side owes a reset, and the reset bout is
 * made only after the grand final's result is written (`BracketAdvanceService`). In that gap, or
 * when the advance failed, the bracket has no bout left yet no champion either.
 *
 * It reads its sides by Registration: a double elimination refuses a team Tournament.
 */
async function resetOwed(db: Db, phase: BracketPhase): Promise<boolean> {
  const config = phase.config_json ?? {};
  if (phase.type !== 'double_elim' || config.grandFinalReset !== true) return false;
  const grandFinalRound = (config.wbRounds ?? 0) + (config.lbRounds ?? 0) + 1;
  const { data: slots, error } = await db
    .from('bracket_slots')
    .select('id, round, registration_a_id')
    .eq('phase_id', phase.id)
    .in('round', [grandFinalRound, grandFinalRound + 1]);
  if (error) throw new Error(`bracket slot read failed: ${error.message}`);
  const rows = (slots ?? []) as Array<{
    id: string;
    round: number;
    registration_a_id: string | null;
  }>;
  const grandFinal = rows.find((slot) => slot.round === grandFinalRound);
  if (!grandFinal) return false;

  const { data: bouts, error: boutError } = await db
    .from('matches')
    .select('bracket_slot_id, winner_registration_id')
    .in(
      'bracket_slot_id',
      rows.map((slot) => slot.id),
    );
  if (boutError) throw new Error(`grand final read failed: ${boutError.message}`);
  const byslot = new Map(
    (
      (bouts ?? []) as Array<{ bracket_slot_id: string; winner_registration_id: string | null }>
    ).map((bout) => [bout.bracket_slot_id, bout]),
  );
  const winner = byslot.get(grandFinal.id)?.winner_registration_id ?? null;
  // The winners' side won it (slot side A, `grandFinalEndsBracket`): the bracket is over.
  if (!winner || winner === grandFinal.registration_a_id) return false;
  const reset = rows.find((slot) => slot.round === grandFinalRound + 1);
  return !reset || !byslot.has(reset.id);
}
