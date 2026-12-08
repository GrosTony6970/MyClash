import { ENTRY_ID_TAKEN_CODE } from '@myclash/types/entry-id-taken';

/**
 * Can a new send save this held hit? Not one scored before its bout's last
 * reset (ruling 290): the server refuses it every time. Not a clock press made
 * more than a day before its send either (operator, 2026-10-10): it only gets
 * older. Not an End the server judged pressed before the bout's time, or on a
 * level bout: the server judges the End at the time it was pressed, which no
 * new send moves. Not a clock press or a round press made before the bout was
 * last put back in play (operator, 2026-10-11): its time does not move either.
 * Not a step of a level bout the server judged on a board that was not level,
 * or at another place of the chain than the tablet counted: the entries the
 * step was tapped on are on the server by then, and a new send finds the same.
 * Not an entry or a press whose id the server holds for another one: a new send
 * carries the same id. (A card, a protest or a change of fighter of a side that is
 * not on the bout any more keeps its Retry, as a bout that waits for a Fighter does:
 * the server's side can come back. `not_a_side` and `lineup_not_a_side` stay out.)
 * Not a change of fighter the tablet holds damaged (`lineup_row_damaged`, our own
 * code): it is never sent, and a new send finds it damaged again.
 * Not a "Duel lost" on a bout that is no series of duels, or "nobody for either team" in an extra
 * duel whose chain holds no draw (slice 6, call 11): a new send finds the same format.
 * So its row in the inbox offers Discard alone, and Retry on the bar leaves it
 * held (ruling 291).
 */
const NEVER_AGAIN = new Set([
  'lineup_row_damaged',
  'scored_before_reset',
  'clock_press_too_old',
  'time_not_finished',
  'level_at_time_unresolved',
  'pressed_before_reopen',
  'bout_not_level',
  'level_step_not_pending',
  'duel_lost_not_duels',
  'duel_lost_both_extra',
  ENTRY_ID_TAKEN_CODE,
]);

/**
 * Of a step of a level bout only. A completed bout takes the step again only
 * after a Reopen, and the step is then from before the bout was put back in
 * play. A round that waits for its next one, or a bout in another round: the
 * round the step was tapped in is over. A clock press and a round press keep
 * their Retry on these codes: another device can cure them.
 */
const NEVER_AGAIN_FOR_A_STEP = new Set([
  'bout_completed',
  'round_awaits_advance',
  'round_not_open',
]);

export function canSendAgain(held: {
  rejectedReason: string;
  rejectedCode?: string;
  kind?: string;
}): boolean {
  const code = held.rejectedCode ?? '';
  // Declared orders, whatever the code (slice 5, Call 17): a Retry would put the refused pair back
  // in the queue, and the tablet's "next" would follow it again. The cure is to enter them again.
  if (held.kind === 'orders') return false;
  if (held.kind === 'level' && NEVER_AGAIN_FOR_A_STEP.has(code)) return false;
  return !NEVER_AGAIN.has(code);
}
