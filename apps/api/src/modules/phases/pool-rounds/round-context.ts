import { ConflictException } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { type PoolRound, type TournamentFormat } from '@myclash/types/tournament-format';
import { databaseFailed } from '../../../common/database-failed';
import { storedKind, type EntrantKind } from '../../events/tournament-kind';
import { poolPhasesOf, type PoolPhase } from '../pool-phases';
import { assertRoundBeforeExists } from './round-locks';
import { formatOrRefused } from '../format-damaged';

/**
 * What preparing and drawing a pool round read first (S2 part 2): the format, the Pool phases, the
 * Tournament's club and its kind (a team Tournament's rounds seat teams, ruling 1427). Refused 409: a round the format lacks (`round_not_in_format`, round 1 too:
 * Generate Pools makes it), and a round whose round before has no Pools (`round_before_missing`).
 */
export async function roundContext(
  db: SupabaseClient,
  tournamentId: string,
  round: PoolRound,
): Promise<{
  format: TournamentFormat;
  phases: PoolPhase[];
  organizationId: string | null;
  kind: EntrantKind;
}> {
  const [tournament, phases] = await Promise.all([
    db
      .from('tournaments')
      .select('format_json, entrant_kind, events(organization_id)')
      .eq('id', tournamentId)
      .maybeSingle(),
    poolPhasesOf(db, tournamentId),
  ]);
  if (tournament.error) throw databaseFailed('the read of tournaments', tournament.error);
  const row = tournament.data as {
    format_json?: unknown;
    entrant_kind?: unknown;
    events?: { organization_id?: string } | null;
  } | null;
  const format = formatOrRefused(row?.format_json ?? null, tournamentId);
  if (round < 2 || round > format.poolRounds) {
    throw new ConflictException({
      code: 'round_not_in_format',
      message: `The Tournament has ${format.poolRounds} pool round(s): round ${round} is not one it prepares or draws.`,
    });
  }
  assertRoundBeforeExists(phases, round);
  return {
    format,
    phases,
    organizationId: row?.events?.organization_id ?? null,
    kind: storedKind(row?.entrant_kind),
  };
}
