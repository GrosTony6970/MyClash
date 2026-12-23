import { formatOrDamaged } from '@myclash/types/tournament-format';
import { databaseFailed } from '../../common/database-failed';
import { readEveryRowOfListOrFault } from '../../common/read-every-row-in-chunks';
import { fillsBracket, type PoolBout } from '../phases/bracket-fill-gate';
import { poolPhasesOf } from '../phases/pool-phases';
import type { SupabaseService } from '../supabase/supabase.service';
import type { TournamentCompletionService } from '../tournament-completion/tournament-completion.service';

type Client = SupabaseService['service'];

/**
 * What the last forfeit of a press will end (ruling 109, the plan's Task 12): the Pools (`round`: one pool
 * round, of a format with several); or the Pools the bracket takes, and MyClash then fills it; or the
 * Tournament. Null: nothing, as nearly always.
 *
 * A PREDICTION of what `onMatchCompleted` does once the forfeits are written, in its order: the bracket, then
 * the Tournament. No rule is here. Each owner is asked its own question with the Matches as the press will
 * leave them: `fillsBracket` (the gate of `populateBracket`) and `TournamentCompletionService.completesOnce`.
 * A format that cannot be read predicts nothing. `team-out-ends.parity.test.ts` presses, and compares.
 */
export type PressEnds = 'pools' | 'round' | 'bracket' | 'tournament' | null;

/** The Matches a press ends, and the ones it puts back; one put back and forfeited again is in both. */
export interface Press {
  forfeited: ReadonlySet<string>;
  putBack?: ReadonlySet<string>;
}

type Bout = Record<string, unknown> & PoolBout & { id: string; phase_id: string };

/** The Matches of these phases, each with the status the press leaves it. */
async function boutsAfter(db: Client, phaseIds: string[], press: Press): Promise<Bout[]> {
  const bouts = await readEveryRowOfListOrFault<Bout>('the read of matches', phaseIds, (piece) =>
    db.from('matches').select('id, phase_id, pool_id, status').in('phase_id', piece),
  );
  return bouts.map((bout) => {
    if (press.forfeited.has(bout.id)) return { ...bout, status: 'completed' };
    return press.putBack?.has(bout.id) ? { ...bout, status: 'scheduled' } : bout;
  });
}

async function storedFormat(db: Client, tournamentId: string) {
  const { data, error } = await db
    .from('tournaments')
    .select('format_json')
    .eq('id', tournamentId)
    .maybeSingle();
  if (error) throw databaseFailed('the read of tournaments', error);
  return formatOrDamaged((data as { format_json?: unknown } | null)?.format_json ?? null);
}

const isOver = ({ status }: Bout) => status === 'completed' || status === 'voided';

export async function pressEnds(
  {
    db,
    completion,
  }: { db: Client; completion: Pick<TournamentCompletionService, 'completesOnce'> },
  tournamentId: string,
  press: Press,
): Promise<PressEnds> {
  const { forfeited, putBack = new Set<string>() } = press;
  if (forfeited.size === 0) return null;
  const format = await storedFormat(db, tournamentId);
  if (format === 'damaged') return null;
  const phases = await poolPhasesOf(db, tournamentId);
  const bouts = await boutsAfter(
    db,
    phases.map((phase) => phase.id),
    press,
  );
  /** The rounds the press ends a Match in: the owners are asked after those alone. */
  const pressed = phases
    .map(({ id, round }) => ({ round, bouts: bouts.filter((bout) => bout.phase_id === id) }))
    .filter((phase) => phase.bouts.some(({ id }) => forfeited.has(id)));
  const last = pressed.find(({ round }) => round === format.poolRounds);
  if (last && (await fillsBracket(db, tournamentId, { format, phases, bouts: last.bouts }))) {
    return 'bracket';
  }
  const toFight = new Set([...putBack].filter((id) => !forfeited.has(id)));
  if (await completion.completesOnce(tournamentId, { over: forfeited, toFight })) {
    return 'tournament';
  }
  if (!pressed.some((phase) => phase.bouts.every(isOver))) return null;
  return format.poolRounds === 1 ? 'pools' : 'round';
}
