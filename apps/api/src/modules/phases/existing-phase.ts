import type { SupabaseClient } from '@supabase/supabase-js';
import { databaseFailed } from '../../common/database-failed';

/** The two kinds of a bracket phase: the only phases `existingPhase` reads. */
export type BracketPhaseType = 'single_elim' | 'double_elim';

/**
 * The Tournament's bracket phase of one of `types`, or null. A Tournament has one bracket; its Pool
 * phases, one per pool round (0313), are read by `poolPhasesOf` (`pool-phases.ts`).
 *
 * The one read of "does this Tournament have a bracket yet". Generate Bracket makes the bracket when
 * it answers none, in a write that asks again under its lock (`generate_bracket`, 0351): two presses at
 * once can both read none. Claude's draft tools refuse on it before they save a draft that Apply would
 * refuse.
 *
 * A failed read THROWS, never "none". Read as "none", a database blip made Generate Pools write a
 * second Pool phase beside the first, when this read served the Pools too: from then on every
 * one-row read of the Pool phase failed on two rows, read as "none" again, and the app could not
 * repair it. It answers through `databaseFailed`: a fault is a 500 in our words; two phases
 * (PGRST116) the 400 `database_refused` (ruling 1152), one answer for one condition.
 */
export async function existingPhase(
  db: SupabaseClient,
  tournamentId: string,
  types: readonly BracketPhaseType[],
): Promise<{ id: string } | null> {
  const { data, error } = await db
    .from('phases')
    .select('id')
    .eq('tournament_id', tournamentId)
    .in('type', [...types])
    .maybeSingle();
  if (error) throw databaseFailed('the read of phases', error);
  return (data as { id: string } | null) ?? null;
}
