/**
 * Why the server holds back a step of a level bout sent late ("Extra time",
 * "Sudden death"; `level-step.ts` on the server). Read BEFORE the other maps
 * for a level row, as `HELD_ROUND` is for a round row and for the same reason.
 * The codes of a bout that moved on meanwhile share one sentence: each ends in
 * "discard it, then check the match with the table".
 */
const LEVEL_NOT_APPLIED = 'scoring.quarantine.levelNotApplied';
export const HELD_LEVEL = new Map([
  ['bout_not_level', 'scoring.quarantine.levelNotLevel'],
  ['level_step_not_pending', 'scoring.quarantine.levelStepNotPending'],
  ['time_not_finished', 'scoring.quarantine.levelTimeNotFinished'],
  ['round_not_open', LEVEL_NOT_APPLIED],
  ['round_awaits_advance', LEVEL_NOT_APPLIED],
  ['bout_completed', LEVEL_NOT_APPLIED],
  ['clock_press_too_old', LEVEL_NOT_APPLIED],
  ['scored_before_reset', LEVEL_NOT_APPLIED],
  ['pressed_before_reopen', LEVEL_NOT_APPLIED],
]);
