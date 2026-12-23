import { ConflictException, type Logger } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { PoolRound } from '@myclash/types/tournament-format';
import { captureApiException } from '../../../common/observability/sentry';
import { logReason } from '../../../common/log-reason';
import { isDrawn, phaseOfRound, type PoolPhase } from '../pool-phases';
import { renumberPreparedRounds } from './pool-round-writes';

/**
 * Pool numbers move only while nothing later is drawn (S2 part 2, spec call 9). Once round 2 is
 * drawn, round 1 is not made again, and no Pool is added to it or taken from it: round 2's bouts,
 * codes and referees name Pools 5 to 8.
 */
export function assertNoLaterRoundDrawn(phases: readonly PoolPhase[], round: PoolRound): void {
  const later = phases.find((phase) => phase.round > round && isDrawn(phase));
  if (later) throw laterRoundDrawn(round, `Pool round ${later.round}`);
}

/** The 409 of it. `later`: the round, when the caller knows which. */
export const laterRoundDrawn = (round: PoolRound, later = 'A later pool round') =>
  new ConflictException({
    code: 'later_round_drawn',
    message: `${later} is drawn: the Pools of round ${round} no longer change.`,
  });

/**
 * A prepared round's seats come with its draw, and nobody is in its bouts before it: refused 409
 * `round_not_drawn`. The one owner of that refusal, so the assistant and the page read the same:
 * - a seat by hand, or a Remove, would make its bouts again without their pistes and times;
 * - a bout by hand would stand in its Pool's round robin: the draw would put others in its place;
 * - a bout voided with nobody in it would reach two Fighters at the draw, voided already.
 */
export function refuseUndrawnRound(roundDrawn: boolean): void {
  if (roundDrawn) return;
  throw new ConflictException({
    code: 'round_not_drawn',
    message: 'This pool round is prepared and not drawn yet: its seats come with the draw.',
  });
}

/** A round stands on the round before: a Pool of round 3 is refused while round 2 has none. */
export function assertRoundBeforeExists(phases: readonly PoolPhase[], round: PoolRound): void {
  if (round > 1 && !phaseOfRound(phases, (round - 1) as PoolRound)) {
    throw new ConflictException({
      code: 'round_before_missing',
      message: `Pool round ${round - 1} has no Pools yet: make it first.`,
    });
  }
}

/** A round is deleted last first: round 1's Pools go only while no later round exists. */
export function assertNoLaterRound(phases: readonly PoolPhase[], round: PoolRound): void {
  const later = phases.find((phase) => phase.round > round);
  if (later) {
    throw new ConflictException({
      code: 'later_round_exists',
      message: `Pool round ${later.round} exists: delete it before the Pools of round ${round}.`,
    });
  }
}

/**
 * Runs a write of a round's Pools, then numbers every prepared round after the rounds before it
 * (`renumber_prepared_rounds`), also when the write failed half-way. Round 1 with 3 Pools left of 4
 * moves a prepared round 2 to Pools 4 to 6. For a Pool added or deleted: Generate Pools and the draw
 * number in their own write. A Tournament with no prepared round renumbers nothing and calls nothing. A renumber that fails is logged and reported, never the
 * write's answer: the next write of a round numbers them again.
 */
export async function thenRenumber<T>(
  deps: { db: SupabaseClient; logger: Pick<Logger, 'error'> },
  tournamentId: string,
  phases: readonly PoolPhase[],
  write: () => Promise<T>,
): Promise<T> {
  if (!phases.some((phase) => phase.round > 1 && !isDrawn(phase))) return write();
  try {
    return await write();
  } finally {
    try {
      await renumberPreparedRounds(deps.db, tournamentId);
    } catch (fault) {
      deps.logger.error(`Renumbering the pool rounds of ${tournamentId}: ${logReason(fault)}`);
      captureApiException(fault, { door: 'phases/pool-rounds-renumber' });
    }
  }
}
