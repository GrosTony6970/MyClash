import type { SupabaseClient } from '@supabase/supabase-js';
import type { PhaseKind } from '@myclash/types/tournament-format';
import { databaseFailed } from '../../common/database-failed';

/**
 * The phases a Tournament has, as its format reads them (S3; spec "Format save"): their types, and
 * its bracket with whether a bout of it has started (ruling 66: the Format tab may change the
 * ending of a bracket that has not, after deleting it). One owner for the format's save (its
 * `format_drops_phase` refusal) and for `GET /tournaments/:id` (the screen closes the parts a phase
 * settles). A Tournament has at most one phase of each type but Pools, one per round (0313), so one
 * read is far under PostgREST's 1000 rows.
 */
export interface TournamentPhases {
  /** The type of each phase that exists, once each. */
  types: PhaseKind[];
  /** Its bracket (single or double elimination); null when it has none. */
  bracket: { id: string; type: PhaseKind; started: boolean } | null;
}

/** "Started" as `populateBracket` reads it: a bout neither scheduled nor voided. */
const NOT_STARTED = '(scheduled,voided)';

/** The two keys `GET /tournaments/:id` answers with, snake case as the rest of its row. */
export async function phasesOfRead(
  db: SupabaseClient,
  tournamentId: string,
): Promise<{ phase_types: PhaseKind[]; bracket: TournamentPhases['bracket'] }> {
  const { types, bracket } = await tournamentPhasesOf(db, tournamentId);
  return { phase_types: types, bracket };
}

export async function tournamentPhasesOf(
  db: SupabaseClient,
  tournamentId: string,
): Promise<TournamentPhases> {
  const { data, error } = await db
    .from('phases')
    .select('id, type')
    .eq('tournament_id', tournamentId);
  if (error) throw databaseFailed('the read of phases', error);
  const rows = (data ?? []) as Array<{ id: string; type: PhaseKind }>;
  const types = [...new Set(rows.map((row) => row.type))];
  const bracketRow = rows.find((row) => row.type === 'single_elim' || row.type === 'double_elim');
  if (!bracketRow) return { types, bracket: null };
  const { data: bouts, error: boutsError } = await db
    .from('matches')
    .select('id')
    .eq('phase_id', bracketRow.id)
    .not('status', 'in', NOT_STARTED)
    .limit(1);
  if (boutsError) throw databaseFailed('the read of matches', boutsError);
  return {
    types,
    bracket: { id: bracketRow.id, type: bracketRow.type, started: (bouts ?? []).length > 0 },
  };
}
