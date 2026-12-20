import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { teamTournamentNotSupported } from '../../common/entrant-kind-refusal';
import { storedKind } from '../events/tournament-kind';
import { databaseFailed } from '../../common/database-failed';
import { isDrawn, type PoolPhase } from '../phases/pool-phases';
import { refuseUndrawnRound } from '../phases/pool-rounds/round-locks';

/**
 * The phase a bout by hand goes into: its Tournament's kind (`tournaments.entrant_kind`, 0281), its
 * pool round (0313) and its Pools.
 */
const MANUAL_BOUT_READ = 'id, type, round, drawn_at, tournaments!inner(entrant_kind), pools(id)';

/** The English sentence of the refusal below; clients translate its `reason`. */
const MANUAL_BOUT_REFUSED =
  'A bout of a team Tournament is not made by hand: its Pools make their bouts.';

/**
 * The phase takes the manual bout (`POST phases/:phaseId/matches`, no screen calls it), or it is
 * refused before anything is placed or written:
 * - the create names its two sides by Registration: it has no team path. A team Tournament is
 *   refused 409 with the 1b-1 reason `team_tournament_not_supported` (call 8). A read that finds no
 *   kind throws (`storedKind`): it must not pass for an individual Tournament;
 * - a pool round prepared and not drawn: 409 `round_not_drawn`, as its seats (`refuseUndrawnRound`);
 * - a bout of a Pool phase with no Pool, or one that names a Pool of another phase: 400
 *   `bout_needs_its_pool`. In round 2 or 3 such a bout stopped every later write of the round:
 *   `write_pool_round` reads the bouts by phase and its plan reads them by Pool, so the two never
 *   agreed (`stale`).
 */
export async function assertTakesBoutByHand(
  db: SupabaseClient,
  { phaseId, poolId }: { phaseId: string; poolId?: string | undefined },
): Promise<void> {
  const { data, error } = await db
    .from('phases')
    .select(MANUAL_BOUT_READ)
    .eq('id', phaseId)
    .maybeSingle();
  if (error) throw databaseFailed('the read of phases', error);
  if (!data) throw new NotFoundException(`Phase ${phaseId} not found`);
  const phase = data as unknown as {
    type: string;
    round: PoolPhase['round'];
    drawn_at: string | null;
    tournaments?: { entrant_kind?: unknown };
    pools: Array<{ id: string }> | null;
  };
  if (storedKind(phase.tournaments?.entrant_kind) === 'team') {
    throw teamTournamentNotSupported(MANUAL_BOUT_REFUSED);
  }
  if (phase.type !== 'pool' && poolId === undefined) return;
  refuseUndrawnRound(isDrawn({ round: phase.round, drawnAt: phase.drawn_at }));
  if (!(phase.pools ?? []).some((pool) => pool.id === poolId)) {
    throw new BadRequestException({
      code: 'bout_needs_its_pool',
      message: 'A bout made by hand in a Pool phase names one of the Pools of that phase.',
    });
  }
}
