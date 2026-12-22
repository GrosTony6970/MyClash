import { formatOrDamaged } from '@myclash/types/tournament-format';
import { databaseFailed } from '../../common/database-failed';
import { readEveryRowOfListOrFault } from '../../common/read-every-row-in-chunks';
import { ELIMINATION_PHASES } from '../format-progress/bracket-over';
import { lastPartOf } from '../format-progress/last-part';
import { bracketTakesUpperOnly } from '../phases/entrant-reads';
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

type PhaseRow = { id: string; type: string; round: number | null };
type Tier = { tier: string | null };
type BoutRow = { id: string; phase_id: string; status: string; pools: Tier | Tier[] | null };

async function readTournament(db: Client, tournamentId: string) {
  const tournament = await db
    .from('tournaments')
    .select('format_json')
    .eq('id', tournamentId)
    .maybeSingle();
  if (tournament.error) throw databaseFailed('the read of tournaments', tournament.error);
  const phases = await db
    .from('phases')
    .select('id, type, round')
    .eq('tournament_id', tournamentId);
  if (phases.error) throw databaseFailed('the read of phases', phases.error);
  const { format_json } = (tournament.data ?? {}) as { format_json?: unknown };
  return {
    format: formatOrDamaged(format_json ?? null),
    phases: (phases.data ?? []) as PhaseRow[],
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
  const { format, phases } = await readTournament(db, tournamentId);
  if (format === 'damaged' || phases.length === 0) return null;
  const bouts = await readEveryRowOfListOrFault<BoutRow>(
    'the read of matches',
    phases.map((phase) => phase.id),
    (piece) => db.from('matches').select('id, phase_id, status, pools(tier)').in('phase_id', piece),
  );
  const isLeft = ({ id, status }: BoutRow) =>
    !forfeited.has(id) && (putBack.has(id) || LEFT.has(status));
  /** The press ends the last Match of these. */
  const endsAll = (some: readonly BoutRow[]) =>
    some.some(({ id }) => forfeited.has(id)) && !some.some(isLeft);

  const lastPart = lastPartOf(format);
  if (lastPart.kind === 'pools' && endsAll(bouts)) return 'tournament';
  const isBracket = ({ type }: PhaseRow) => ELIMINATION_PHASES.some((one) => one === type);
  const bracket = new Set(phases.filter(isBracket).map((phase) => phase.id));
  const started = bouts.some(
    ({ phase_id, status }) =>
      bracket.has(phase_id) && status !== 'scheduled' && status !== 'voided',
  );
  const tierOf = ({ pools }: BoutRow) => (Array.isArray(pools) ? pools[0] : pools)?.tier ?? null;
  const upperOnly = bracketTakesUpperOnly(format);
  const inRound = (round: number) => (bout: BoutRow) =>
    phases.some(
      (phase) =>
        phase.id === bout.phase_id && phase.type === 'pool' && (phase.round ?? 1) === round,
    );
  const seeding = bouts
    .filter(inRound(format.poolRounds))
    .filter((bout) => !upperOnly || tierOf(bout) === 'upper');
  if (bracket.size > 0 && !started && endsAll(seeding)) return 'bracket';
  const rounds = phases.filter(({ type }) => type === 'pool').map(({ round }) => round ?? 1);
  return rounds.some((round) => endsAll(bouts.filter(inRound(round)))) ? 'pools' : null;
}
