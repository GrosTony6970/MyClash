import { BadRequestException } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { type PoolRound, type TournamentFormat } from '@myclash/types/tournament-format';
import { databaseFailed } from '../../common/database-failed';
import { formatOrRefused } from './format-damaged';

/**
 * The Pool phases of a Tournament, one per pool round (S2 part 2, migration 0313). THE one read of
 * them: `pool-phase-reads.test.ts` refuses any other way. A screen that forgot about rounds would
 * mix two rounds in one table in silence, the same Fighter twice; through this module each reader
 * names the round it means.
 *
 * Round 1 always has its Fighters. A later round may be prepared, its bouts with nobody in them,
 * and is drawn when it gets its names (`drawn_at`).
 */
export interface PoolPhase {
  id: string;
  round: PoolRound;
  drawnAt: string | null;
  config: Record<string, unknown>;
}

interface PoolPhaseRow {
  id: string;
  round: number | null;
  drawn_at: string | null;
  config_json: Record<string, unknown> | null;
}

/** Every Pool phase of the Tournament, by round. A failed read throws (`databaseFailed`). */
export async function poolPhasesOf(db: SupabaseClient, tournamentId: string): Promise<PoolPhase[]> {
  const { data, error } = await db
    .from('phases')
    .select('id, round, drawn_at, config_json')
    .eq('tournament_id', tournamentId)
    .eq('type', 'pool')
    .order('round', { ascending: true });
  if (error) throw databaseFailed('the read of phases', error);
  return ((data ?? []) as PoolPhaseRow[]).map((row) => ({
    id: row.id,
    round: (row.round ?? 1) as PoolRound,
    drawnAt: row.drawn_at,
    config: row.config_json ?? {},
  }));
}

/** Round 1 always has its Fighters; a later round has them once it is drawn. */
export const isDrawn = (phase: Pick<PoolPhase, 'round' | 'drawnAt'>): boolean =>
  phase.round === 1 || phase.drawnAt !== null;

/** The round a reader who names none is shown: the last drawn one, else 1. */
export function shownRound(phases: readonly PoolPhase[]): PoolRound {
  return phases
    .filter(isDrawn)
    .reduce<PoolRound>((last, phase) => Math.max(last, phase.round) as PoolRound, 1);
}

/** A `?round=` of 1, 2 or 3; none when it is left out. Anything else is refused 400. */
export function poolRoundOfQuery(raw: string | undefined): PoolRound | undefined {
  if (raw === undefined) return undefined;
  if (raw === '1' || raw === '2' || raw === '3') return Number(raw) as PoolRound;
  throw new BadRequestException({
    code: 'pool_round_unknown',
    message: 'A pool round is 1, 2 or 3.',
  });
}

/** The phase of `round`, or none. */
export const phaseOfRound = (
  phases: readonly PoolPhase[],
  round: PoolRound,
): PoolPhase | undefined => phases.find((phase) => phase.round === round);

/**
 * The Pool number `round`'s first one goes on from (decision 30): the highest of the rounds before.
 * Round 2 after Pools 1 to 4 starts at Pool 5; a Pool deleted from round 1 leaves its gap, never a
 * number used twice. The one rule `renumber_prepared_rounds` (0315) numbers by too.
 */
export async function poolsBefore(
  db: SupabaseClient,
  tournamentId: string,
  round: PoolRound,
): Promise<number> {
  if (round === 1) return 0;
  const earlier = (await poolPhasesOf(db, tournamentId)).filter((phase) => phase.round < round);
  if (earlier.length === 0) return 0;
  const { data, error } = await db
    .from('pools')
    .select('sort_order')
    .in(
      'phase_id',
      earlier.map((phase) => phase.id),
    )
    .order('sort_order', { ascending: false })
    .limit(1);
  if (error) throw databaseFailed('the read of pools', error);
  const [last] = (data ?? []) as Array<{ sort_order: number | null }>;
  return last ? (last.sort_order ?? 0) + 1 : 0;
}

/**
 * The Tournament's stored format (0313): none stored is one round. A failed read throws; a damaged
 * format is refused 409 `format_damaged` (ruling 84).
 */
export async function formatOfTournament(
  db: SupabaseClient,
  tournamentId: string,
): Promise<TournamentFormat> {
  const { data, error } = await db
    .from('tournaments')
    .select('format_json')
    .eq('id', tournamentId)
    .maybeSingle();
  if (error) throw databaseFailed('the read of tournaments', error);
  // A damaged format is a named 409 on its own pages, never a 5xx (ruling 84).
  return formatOrRefused(
    (data as { format_json?: unknown } | null)?.format_json ?? null,
    tournamentId,
  );
}
