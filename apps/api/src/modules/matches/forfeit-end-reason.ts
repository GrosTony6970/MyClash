import { BadRequestException } from '@nestjs/common';
import { isBlackCardReason, isOverrideReason } from '@myclash/rulesets';
import { MATCH_HELD_BY_FORFEIT_CODE } from '@myclash/types/match-held-by-forfeit';

/**
 * Map a forfeit reason to the persisted `matches.end_reason` value so the
 * referee pad + external scoreboard can label HOW a match ended.
 *
 * Three outcomes, because `match_forfeits` now holds two different things:
 *   - 'black_card' — black-card forfeits (the pad/TV show "BLACK CARD")
 *   - 'forfeit'    — every other forfeit reason
 *   - 'override'   — a corrected result. Nobody forfeited, so labelling one
 *                    "FORFEIT" on the pad and the hall screen would announce a
 *                    withdrawal that never happened.
 *
 * Forfeit reasons: 'injury' | 'voluntary' | 'black_card_1' | 'black_card_2'
 * | 'conduct_violation'. Override reasons: 'referee_decision' |
 * 'admin_correction' | 'technical_failure'. See CreateMatchForfeitDto, which
 * takes both from `@myclash/rulesets`.
 */
export function forfeitEndReason(reason: string): 'black_card' | 'forfeit' | 'override' {
  if (isOverrideReason(reason)) return 'override';
  return isBlackCardReason(reason) ? 'black_card' : 'forfeit';
}

/**
 * Named one by one: a value added above fails the typecheck until it is placed here. 0295's
 * `swap_exchange_sides` holds the same list; `matches.swap-colours.test.ts` keeps them equal.
 */
export const RECORD_END_REASONS: Record<ReturnType<typeof forfeitEndReason>, true> = {
  black_card: true,
  forfeit: true,
  override: true,
};

/**
 * The end reasons of a bout that somebody gave up, or was put out of. An `override` is a forfeit
 * record too, but it holds the result of a bout that was fought, put by hand. The one list for "a
 * forfeit with no Start was not fought" (team size lock, attended bouts, head-to-head).
 */
export const GIVEN_UP_REASONS: readonly string[] = ['forfeit', 'black_card'] satisfies Array<
  ReturnType<typeof forfeitEndReason>
>;

/** The two columns of a finished bout that say whether it was fought. */
export type EndedBout = { started_at: string | null; end_reason: string | null };

/** A finished bout was fought, unless it was given up before its Start (ruling 1740). */
export const wasFought = (bout: EndedBout): boolean =>
  bout.started_at !== null || !GIVEN_UP_REASONS.includes(bout.end_reason ?? '');

/**
 * Does this bout's ROW say a `match_forfeits` record ended it?
 *
 * The row's half of ruling 322 (`ScoringService.heldByLiveRecord` asks the
 * record too). It costs no read, so a bout that ended on the board never pays
 * for the question. It is not enough alone: the hold ends with the record,
 * whatever a row still says, so no row can hold a bout for ever.
 */
export function endedByForfeitRecord(bout: { status?: unknown; end_reason?: unknown }): boolean {
  return (
    bout.status === 'completed' && Object.keys(RECORD_END_REASONS).includes(String(bout.end_reason))
  );
}

/**
 * The refusal of a door that moves what a held bout's result is read from (ruling 322): the
 * colour swap, asked before it writes (`ScoringService.assertNoRecordHolds`) and by its database
 * function (0295, `match_held_by_forfeit:`), which closes the gap between the two.
 */
export function forfeitHoldsMatch(): BadRequestException {
  return new BadRequestException({
    message: 'A forfeit holds this match: take the forfeit back first',
    code: MATCH_HELD_BY_FORFEIT_CODE,
  });
}
