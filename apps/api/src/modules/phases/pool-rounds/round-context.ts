import { ConflictException } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  tournamentFormatOf,
  type PoolRound,
  type TournamentFormat,
} from '@myclash/types/tournament-format';
import { databaseFailed } from '../../../common/database-failed';
import { phaseOfRound, poolPhasesOf, type PoolPhase } from '../pool-phases';

/**
 * What preparing and drawing a pool round read first (S2 part 2): the format, the Pool phases and
 * the Tournament's club. Refused 409: a round the format lacks (`round_not_in_format`, round 1 too:
 * Generate Pools makes it), and a round whose round before has no Pools (`round_before_missing`).
 */
export async function roundContext(
  db: SupabaseClient,
  tournamentId: string,
  round: PoolRound,
): Promise<{ format: TournamentFormat; phases: PoolPhase[]; organizationId: string | null }> {
  const [tournament, phases] = await Promise.all([
    db
      .from('tournaments')
      .select('format_json, events(organization_id)')
      .eq('id', tournamentId)
      .maybeSingle(),
    poolPhasesOf(db, tournamentId),
  ]);
  if (tournament.error) throw databaseFailed('the read of tournaments', tournament.error);
  const row = tournament.data as {
    format_json?: unknown;
    events?: { organization_id?: string } | null;
  } | null;
  const format = tournamentFormatOf(row?.format_json ?? null);
  if (round < 2 || round > format.poolRounds) {
    throw new ConflictException({
      code: 'round_not_in_format',
      message: `The Tournament has ${format.poolRounds} pool round(s): round ${round} is not one it prepares or draws.`,
    });
  }
  if (!phaseOfRound(phases, (round - 1) as PoolRound)) {
    throw new ConflictException({
      code: 'round_before_missing',
      message: `Pool round ${round - 1} has no Pools yet: make it first.`,
    });
  }
  return { format, phases, organizationId: row?.events?.organization_id ?? null };
}
