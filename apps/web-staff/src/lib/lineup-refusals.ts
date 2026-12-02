/**
 * Why the server holds back a change of fighter (slice 2b, ruling 1192), by its code: the codes
 * whose shared words do not fit one. `heldReason` reads this map FIRST for a `lineup` row, as it
 * reads `HELD_ROUND` for a round row. The shared words still say the rest: a frozen Event, a locked
 * bout, a gone bout, an id taken, a database refusal, a tablet not allowed ("this entry" fits).
 *
 * A Map: a server's `code` looked up in an object finds `constructor`.
 */
import { LINEUP_NOT_A_SIDE_CODE } from '@myclash/types/lineup-not-a-side';

export const HELD_LINEUP = new Map([
  // The team left the bout (a bracket re-fill). It can be put back: the Retry stays.
  [LINEUP_NOT_A_SIDE_CODE, 'pad.quarantine.lineupNotASide'],
  // The shared words say "scored", and the clock press's say "clock press".
  ['scored_before_reset', 'pad.quarantine.lineupBeforeReset'],
  ['clock_press_too_old', 'pad.quarantine.lineupTooOld'],
  // Our own code: the store holds the row damaged, and it was never sent. Discard only.
  ['lineup_row_damaged', 'pad.quarantine.lineupDamaged'],
]);

/**
 * A change of fighter refused with a code the pad has no words for (a refused shape, a code of an
 * API newer than this pad). Never the server's English: the inbox says a reason in the reader's
 * language (ruling 1192), and the i18n lint reads JSX only, so the tests are the guard.
 */
export const LINEUP_REFUSED = 'pad.quarantine.lineupRefused';
