import { formatOrDamaged } from '@myclash/types/tournament-format';
import { databaseFailed } from '../../common/database-failed';
import { readEveryRowOfListOrFault } from '../../common/read-every-row-in-chunks';
import { ELIMINATION_PHASES } from '../format-progress/bracket-over';
import { lastPartOf } from '../format-progress/last-part';
import { bracketTakesUpperOnly } from '../phases/entrant-reads';
import { poolPhasesOf } from '../phases/pool-phases';
import type { SupabaseService } from '../supabase/supabase.service';

type Client = SupabaseService['service'];

/**
 * What the last forfeit of a press will end (ruling 109, the plan's Task 12): the Pools of a round, or the
 * Pools the bracket is seeded from (MyClash then seeds it), or the Tournament, when its format ends there.
 * Null: a Match is left to fight, as nearly always.
 *
 * A PREDICTION, of what `onMatchCompleted` does once the forfeits are written: "all the Pools the bracket
 * takes are over, and no Match of the bracket started" is `populateBracket`'s gate, and "nothing is left to
 * fight, and the format ends with its Pools" `FormatProgressService`'s. A damaged format predicts nothing.
 */
export type PressEnds = 'pools' | 'bracket' | 'tournament' | null;

const LEFT: ReadonlySet<string> = new Set(['scheduled', 'running', 'paused']);

type Tier = { tier: string | null };
type BoutRow = { id: string; phase_id: string; status: string; pools: Tier | Tier[] | null };

async function readTournament(db: Client, tournamentId: string) {
  const tournament = await db
    .from('tournaments')
    .select('format_json')
    .eq('id', tournamentId)
    .maybeSingle();
  if (tournament.error) throw databaseFailed('the read of tournaments', tournament.error);
  const brackets = await db
    .from('phases')
    .select('id')
    .eq('tournament_id', tournamentId)
    .in('type', [...ELIMINATION_PHASES]);
  if (brackets.error) throw databaseFailed('the read of phases', brackets.error);
  const { format_json } = (tournament.data ?? {}) as { format_json?: unknown };
  return {
    format: formatOrDamaged(format_json ?? null),
    pools: await poolPhasesOf(db, tournamentId),
    brackets: ((brackets.data ?? []) as Array<{ id: string }>).map((phase) => phase.id),
  };
}

/**
 * `forfeited`: the Matches the press ends; `putBack`: the ones it leaves to fight again. Nothing forfeited
 * ends nothing.
 */
export async function pressEnds(
  db: Client,
  tournamentId: string,
  {
    forfeited,
    putBack = new Set(),
  }: { forfeited: ReadonlySet<string>; putBack?: ReadonlySet<string> },
): Promise<PressEnds> {
  if (forfeited.size === 0) return null;
  const { format, pools, brackets } = await readTournament(db, tournamentId);
  if (format === 'damaged') return null;
  const bouts = await readEveryRowOfListOrFault<BoutRow>(
    'the read of matches',
    [...pools.map((phase) => phase.id), ...brackets],
    (piece) => db.from('matches').select('id, phase_id, status, pools(tier)').in('phase_id', piece),
  );
  const isLeft = ({ id, status }: BoutRow) =>
    !forfeited.has(id) && (putBack.has(id) || LEFT.has(status));
  /** The press ends the last Match of these. */
  const endsAll = (some: readonly BoutRow[]) =>
    some.some(({ id }) => forfeited.has(id)) && !some.some(isLeft);

  const lastPart = lastPartOf(format);
  if (lastPart.kind === 'pools' && endsAll(bouts)) return 'tournament';
  const started = bouts.some(
    ({ phase_id, status }) =>
      brackets.includes(phase_id) && status !== 'scheduled' && status !== 'voided',
  );
  const tierOf = ({ pools }: BoutRow) => (Array.isArray(pools) ? pools[0] : pools)?.tier ?? null;
  const upperOnly = bracketTakesUpperOnly(format);
  const inRound = (round: number) => (bout: BoutRow) =>
    pools.some((phase) => phase.id === bout.phase_id && phase.round === round);
  const seeding = bouts
    .filter(inRound(format.poolRounds))
    .filter((bout) => !upperOnly || tierOf(bout) === 'upper');
  if (brackets.length > 0 && !started && endsAll(seeding)) return 'bracket';
  return pools.some(({ round }) => endsAll(bouts.filter(inRound(round)))) ? 'pools' : null;
}
