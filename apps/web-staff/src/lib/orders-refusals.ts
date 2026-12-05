/**
 * Why the server holds back declared orders (slice 5, Call 17), by its code. `heldReason` reads this
 * map FIRST for an `orders` row, as it reads `HELD_LINEUP` for a `lineup` row. Each refusal is
 * Discard only (`canSendAgain`), and each sentence says so, with the cure: enter the orders again,
 * or ask an organiser where a new pair would meet the same refusal.
 *
 * A Map: a server's `code` looked up in an object finds `constructor`.
 */
import { MATCH_NOT_FOUND_CODE } from '@myclash/types/match-not-found';
import {
  ORDERS_ALREADY_DECLARED_CODE,
  ORDERS_BOUT_STARTED_CODE,
  ORDERS_INCOMPLETE_CODE,
  ORDERS_NOT_A_SIDE_CODE,
} from '@myclash/types/orders-refusals';

const ORDERS_ASK_AN_ORGANISER = 'pad.quarantine.ordersAskAnOrganiser';

export const HELD_ORDERS = new Map([
  [ORDERS_ALREADY_DECLARED_CODE, 'pad.quarantine.ordersAlreadyDeclared'],
  [ORDERS_BOUT_STARTED_CODE, 'pad.quarantine.ordersBoutStarted'],
  [ORDERS_NOT_A_SIDE_CODE, 'pad.quarantine.ordersNotASide'],
  [ORDERS_INCOMPLETE_CODE, 'pad.quarantine.ordersIncomplete'],
  // A new pair meets the same refusal: no "enter them again" (a locked bout, an Event over, a
  // tablet not allowed on the bout, a bout gone from the server). The shared sentences of these
  // codes say "retry".
  ['match_locked', ORDERS_ASK_AN_ORGANISER],
  ['event_results_frozen', ORDERS_ASK_AN_ORGANISER],
  ['FORBIDDEN', ORDERS_ASK_AN_ORGANISER],
  [MATCH_NOT_FOUND_CODE, ORDERS_ASK_AN_ORGANISER],
]);

/**
 * Declared orders refused with any other code: one of a newer API, a refused shape, and the shared
 * codes too (a database refusal). Their shared sentences say "retry",
 * and declared orders have no Retry. Never the server's English (ruling 1192).
 */
export const ORDERS_REFUSED = 'pad.quarantine.ordersRefused';
