/**
 * Why the API refused a reset or a reopen, in words a referee can act on.
 *
 * The pad used to render `body.message` verbatim, which is English written for
 * whoever reads the logs — "A later bout has already been fought. Undoing this
 * result would invalidate it." A scorekeeper mid-event needs to know what to do
 * next, in the language the rest of the pad is in.
 *
 * NO PRE-FLIGHT HERE, deliberately — this is not `UncompleteConfirm.tsx` with
 * the fetch swapped out. Two reasons the organiser app's shape does not port:
 *
 *   1. The pad is offline-capable. `sw.js` answers every `/api/` request with a
 *      synthetic `{error:'offline', status:503}` and never caches one, so a GET
 *      pre-flight cannot resolve offline — it would show a spinner that never
 *      finishes, on the surface that most needs to keep working.
 *   2. A PIN scorekeeper gets `canDiscardDependentResults: false`, so the answer
 *      a pre-flight would give them is always "ask an organiser". Asking the
 *      server first to be told that costs a round trip to learn nothing.
 *
 * So it maps the `code` the refusal already carries. The server keeps deciding;
 * the pad only translates. Anything unrecognised falls through to the server's
 * own words rather than a generic apology — same principle as
 * `QuarantineInbox.tsx`, where the server's message is the useful part. A server
 * fault has no words to keep (a scrubbed 5xx): the caller's own key says it.
 *
 * ── That switch did not fire until 2026-08-21 ───────────────────────────────
 * The codes below are thrown as `ConflictException({ message, foughtCount,
 * code })`, and the exception filter used to send `code` at the top level from
 * the STATUS — 'CONFLICT' — while the thrower's own code and payload went into
 * `details`. So `body.code` never matched a case, and every refusal fell to
 * `body.message`: the API English this file was written to stop a referee
 * reading. The filter folds both throw shapes into one `code` now, and this
 * takes an `ApiFailure`, which carries `code` and the payload bag separately.
 *
 * `foughtCount` was the same bug one level down — it lived in `details` too, so
 * even a matching case would have said "a later bout" for three of them.
 */

import { failureMessage, type ApiFailure } from '@myclash/api-client';
import { ALREADY_VOIDED_CODE } from '@myclash/types/already-voided';
import { CLOCK_STATUS_REFUSED_CODE } from '@myclash/types/clock-status-refused';
import { DATABASE_REFUSED_CODE } from '@myclash/types/database-refused';
import { ENTRY_ID_TAKEN_CODE } from '@myclash/types/entry-id-taken';
import {
  EXCHANGE_NOT_FOUND_CODE,
  PENALTY_NOT_FOUND_CODE,
  PROTEST_NOT_FOUND_CODE,
} from '@myclash/types/entry-not-found';
import { MATCH_ALREADY_CLOSED_CODE } from '@myclash/types/match-already-closed';
import { MATCH_HELD_BY_FORFEIT_CODE } from '@myclash/types/match-held-by-forfeit';
import { MATCH_NOT_FOUND_CODE } from '@myclash/types/match-not-found';
import { NO_PENALTY_RULESET_CODE } from '@myclash/types/no-penalty-ruleset';
import { NOT_A_SIDE_CODE } from '@myclash/types/not-a-side';
import { ORGANISER_ONLY_CODE } from '@myclash/types/organiser-only';
import { SEQUENCE_TAKEN_CODE } from '@myclash/types/sequence-taken';
import { tellCallerRefusal, tellSessionEnded } from '../offline/caller-refusal';
import { kindOf, type RejectedEntry } from '../offline/db';
import { HELD_LINEUP, LINEUP_REFUSED } from './lineup-refusals';
import { HELD_ORDERS, ORDERS_REFUSED } from './orders-refusals';

export type Translate = (key: string, values?: Record<string, string | number>) => string;

// Literal keys, never composed — the i18n reverse sweep resolves a dotted string
// literal but needs a MANUAL_PREFIXES entry for anything templated.
const DEPENDENTS_ONE = 'scoring.corrections.dependentsBlockedOne';
const DEPENDENTS_MANY = 'scoring.corrections.dependentsBlockedMany';
const FORFEIT_BLOCKED = 'scoring.corrections.forfeitBlocked';
const SWISS_AHEAD = 'scoring.corrections.swissRoundAhead';
const ORGANISER_ONLY = 'scoring.corrections.organiserOnly';
const ENTRY_GONE = 'pad.corrections.entryGone';
const OFFLINE = 'scoring.corrections.offlineRefusal';
const MAINTENANCE = 'scoring.corrections.maintenanceRefusal';
const LATER_BOUT_FOUGHT = 'scoring.corrections.laterBoutFought';
const LEAVES_BOUT_LEVEL = 'scoring.corrections.leavesBoutLevel';
const CLOSED_ROUND_RESULT = 'scoring.corrections.closedRoundResult';
const EVENT_OVER = 'scoring.corrections.eventOver';
const BLACK_CARD_UNDO_REFUSED = 'scoring.corrections.blackCardUndoRefused';
const ACCOUNT_CANNOT_SCORE = 'scoring.corrections.accountCannotScore';
const PIN_DISABLED = 'scoring.corrections.pinDisabled';
const PIN_ROLE_CANNOT_SCORE = 'scoring.corrections.pinRoleCannotScore';
const HELD_EVENT_OVER = 'scoring.quarantine.eventOver';
const HELD_NOT_ALLOWED = 'scoring.quarantine.notAllowed';
const HELD_NOT_STARTED = 'scoring.quarantine.boutNotStarted';
const HELD_BEFORE_RESET = 'scoring.quarantine.scoredBeforeReset';
const HELD_LOCKED = 'scoring.quarantine.boutLocked';
const BOUT_LOCKED = 'scoring.corrections.boutLocked';
const NOT_STARTED = 'scoring.corrections.boutNotStarted';
const COMPLETED_MEANWHILE = 'scoring.corrections.boutCompletedMeanwhile';
const LEVEL_EXTRA_TIME = 'scoring.level.refusedExtraTime';
const LEVEL_SUDDEN_DEATH = 'scoring.level.refusedSuddenDeath';
export const TIME_NOT_FINISHED = 'scoring.level.refusedTimeNotFinished';
/** No team is out under survivor, with time left or no time limit (rulings 1289, 1290). */
export const SURVIVOR_NOT_OVER = 'pad.swap.survivorNotOver';
const RESET_AFTER_LEVEL_STEP = 'scoring.level.resetRefused';
const SESSION_ENDED = 'scoring.corrections.sessionEnded';
const START_NEXT_ROUND_FIRST = 'scoring.rounds.startNextRoundFirst';
const START_NEXT_DUEL_FIRST = 'scoring.rounds.startNextDuelFirst';
const HELD_PRESS_BOUT_COMPLETED = 'scoring.quarantine.pressBoutCompleted';
const HELD_PRESS_OUT_OF_ORDER = 'scoring.quarantine.pressOutOfOrder';
const HELD_PRESS_TOO_OLD = 'scoring.quarantine.pressTooOld';
const HELD_END_LEVEL = 'scoring.quarantine.endLevel';

/**
 * The API's code on the 401 of an organiser's door asked by a live PIN session
 * (`organizerSessionRequired` in its `staff/scoring-refusals.ts`).
 */
const ORGANISER_DOOR = 'organizer_session_required';

/**
 * `t()` has no plural engine, so one needs its own key rather than "the 1 later
 * bouts". Same convention as the organiser app's `counted`.
 */
const counted = (t: Translate, one: string, many: string, count: number): string =>
  count === 1 ? t(one) : t(many, { count });

/** How many later bouts a refusal says would be discarded. */
function foughtCount(details: Record<string, unknown> | null): number {
  const count = details?.['foughtCount'];
  return typeof count === 'number' && Number.isFinite(count) && count > 0 ? count : 1;
}

/**
 * What a referee does about a bout that is level when the clock runs out.
 *
 * Sudden death is the fallback, and deliberately: it is the only remedy that
 * needs no number, so an unrecognised or missing `remedy` still tells the
 * referee something true — play on until one of them leads.
 */
export function levelAtTime(t: Translate, details: Record<string, unknown> | null): string {
  const seconds = details?.['seconds'];
  if (details?.['remedy'] === 'extra_time' && typeof seconds === 'number') {
    return t(LEVEL_EXTRA_TIME, { seconds });
  }
  return t(LEVEL_SUDDEN_DEATH);
}

/**
 * A correction on a finished bout lands whole or not at all (ruling 226), and
 * so does one on a closed round of a best-of series (ruling 247), and the undo
 * of a black card whose forfeit cannot be taken back (ruling 319). So is any
 * write to a locked bout (the API's `matchLocked`). A Map: a
 * server's `code` looked up in an object finds `constructor`.
 */
const REFUSED_WHOLE = new Map([
  ['match_locked', BOUT_LOCKED],
  ['correction_later_bout_fought', LATER_BOUT_FOUGHT],
  ['correction_leaves_bout_level', LEAVES_BOUT_LEVEL],
  ['correction_changes_closed_round', CLOSED_ROUND_RESULT],
  ['black_card_undo_refused', BLACK_CARD_UNDO_REFUSED],
  // The clock, started between two rounds of a best-of bout: this tablet's
  // screen is behind the table's, which shows "Round complete".
  ['round_awaits_advance', START_NEXT_ROUND_FIRST],
  // A Reopen or Reset asked of the server at once (`askServerClock`), which met
  // the bout completed on its way. Start, Halt and Resume go through the queue,
  // so their refusal reads HELD_PRESS's words instead.
  ['bout_completed', COMPLETED_MEANWHILE],
  // "Reset clock" once extra time or sudden death is under way (operator, 2026-10-16).
  ['reset_after_level_step', RESET_AFTER_LEVEL_STEP],
  // A forfeit recorded on rules that do not parse (a hand-edited archive, rulings 63-76).
  ['forfeit_rules_invalid', 'scoring.forfeits.rulesInvalid'],
  // The colour swap on a bout that waits for a Fighter (operator, 2026-11-24).
  ['bout_side_missing', 'pad.corrections.boutSideMissing'],
  // The database refused a value or a constraint of this call (ruling 1148).
  [DATABASE_REFUSED_CODE, 'common.apiFailure.databaseRefused'],
  // The colour swap of a bout a forfeit decides (ruling 322).
  [MATCH_HELD_BY_FORFEIT_CODE, 'pad.corrections.heldByForfeit'],
  // A forfeit on a bout that is over: it ended otherwise, or by this same forfeit, whose first
  // answer was lost. The code does not tell the two apart.
  [MATCH_ALREADY_CLOSED_CODE, 'pad.corrections.alreadyClosed'],
  // A Reopen or Reset clock: the other presses go through the queue, with their own codes.
  [CLOCK_STATUS_REFUSED_CODE, 'pad.corrections.clockRefused'],
  // Unlock.
  [ORGANISER_ONLY_CODE, ORGANISER_ONLY],
  [MATCH_NOT_FOUND_CODE, 'pad.corrections.boutGone'],
  // An undo or an edit of an entry that is not there, or an edit of a voided one. The undo of a
  // voided one is done (`askVoid`).
  [EXCHANGE_NOT_FOUND_CODE, ENTRY_GONE],
  [PENALTY_NOT_FOUND_CODE, ENTRY_GONE],
  [PROTEST_NOT_FOUND_CODE, ENTRY_GONE],
  [ALREADY_VOIDED_CODE, 'pad.corrections.alreadyVoided'],
  // The forfeit panel: a reserve took the Fighter's place since (ruling 1215).
  [NOT_A_SIDE_CODE, 'pad.corrections.notASide'],
]);

/**
 * Why the server holds back a clock press the tablet sent late
 * (`late-press.ts` on the server), by its code. A Map: see `REFUSED_WHOLE`.
 */
const HELD_PRESS = new Map([
  ['bout_completed', HELD_PRESS_BOUT_COMPLETED],
  ['clock_press_out_of_order', HELD_PRESS_OUT_OF_ORDER],
  ['clock_press_too_old', HELD_PRESS_TOO_OLD],
  // Made before somebody put the bout back in play (`press-before-reopen.ts`).
  ['pressed_before_reopen', 'scoring.quarantine.pressBeforeReopen'],
  ['round_awaits_advance', START_NEXT_ROUND_FIRST],
  ['time_not_finished', TIME_NOT_FINISHED],
  // An "End match" on a board the server reads as level, at its time. An "End
  // round" too: a round row with no words of its own for a code reads this map.
  ['level_at_time_unresolved', HELD_END_LEVEL],
  // A Start, a hit or a card for a bout that waits for a Fighter (operator, 2026-11-24). Every
  // kind of held row falls through to this map, so its words fit each one.
  ['bout_side_missing', 'pad.quarantine.boutSideMissing'],
  // The database refused the row (ruling 1148): every kind, as the line above. A taken number is a
  // hit's, a card's or a protest's: a press has none.
  [DATABASE_REFUSED_CODE, 'pad.quarantine.databaseRefused'],
  [SEQUENCE_TAKEN_CODE, 'pad.quarantine.sequenceTaken'],
  // The check every queued entry passes did not find its bout: a 400, where a 404 is kept.
  [MATCH_NOT_FOUND_CODE, 'pad.quarantine.boutGone'],
  // The server holds another row under this row's id.
  [ENTRY_ID_TAKEN_CODE, 'pad.quarantine.entryIdTaken'],
  // A card or a protest queued for a side that is not on the bout any more (ruling 1215).
  [NOT_A_SIDE_CODE, 'pad.quarantine.notASide'],
  // A card of the list, on a bout whose penalty rules were taken off.
  [NO_PENALTY_RULESET_CODE, 'pad.quarantine.noPenaltyRules'],
]);

/**
 * Why the server holds back "Start round N" or "End round" sent late
 * (`round-advance.ts`, `round-end.ts` on the server). Read BEFORE the other
 * maps for a round row: four of these codes are also a clock press's or a
 * hit's, whose sentences say "this clock press" and "enter it again by hand".
 * The first two stay curable by a Retry: another device may close or open the
 * round meanwhile.
 */
const HELD_ROUND = new Map([
  ['round_not_waiting', 'scoring.quarantine.roundNotWaiting'],
  ['round_not_open', 'scoring.quarantine.roundNotOpen'],
  ['bout_completed', 'scoring.quarantine.roundBoutCompleted'],
  ['clock_press_too_old', 'scoring.quarantine.roundTooOld'],
  ['scored_before_reset', 'scoring.quarantine.roundBeforeReset'],
  ['pressed_before_reopen', 'scoring.quarantine.roundBeforeReopen'],
  ['duel_lost_not_duels', 'scoring.quarantine.duelLostNotDuels'],
  ['duel_lost_both_extra', 'scoring.quarantine.duelLostBothExtra'],
]);

/**
 * Why the server holds back a step of a level bout sent late ("Extra time",
 * "Sudden death"; `level-step.ts` on the server). Read BEFORE the other maps
 * for a level row, as `HELD_ROUND` is for a round row and for the same reason.
 * The codes of a bout that moved on meanwhile share one sentence: each ends in
 * "discard it, then check the match with the table".
 */
const LEVEL_NOT_APPLIED = 'scoring.quarantine.levelNotApplied';
const HELD_LEVEL = new Map([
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

/** The map read first for a held row of this kind: its own words for a code others share. */
const HELD_BY_KIND = new Map([
  ['round', HELD_ROUND],
  ['level', HELD_LEVEL],
  ['lineup', HELD_LINEUP],
  ['orders', HELD_ORDERS],
]);

/**
 * Why a queued hit is held, for the refused-hits inbox. A refusal the pad knows
 * by its `code` is said in the reader's language; any other keeps the server's
 * own words, which are the useful part there. An End pressed on a survivor bout
 * (`endScore.survivor`) that the server refuses `time_not_finished` gets
 * survivor's words: no team is out (rulings 1289, 1290), never a level board.
 * `duels`: the bout runs a series of duels (its screen's plan, or its kept copy's
 * in the inbox): a Start held between two duels says "duel".
 */
export function heldReason(
  held: Pick<RejectedEntry, 'rejectedReason' | 'rejectedCode' | 'kind' | 'endScore'>,
  t: Translate,
  duels = false,
): string {
  const own = HELD_BY_KIND.get(held.kind ?? '')?.get(held.rejectedCode ?? '');
  if (own) return t(own);
  // Discard only (Call 17): no shared sentence, which may say "retry".
  if (kindOf(held) === 'orders') return t(ORDERS_REFUSED);
  if (held.rejectedCode === 'event_results_frozen') return t(HELD_EVENT_OVER);
  // Ruling 286: the bout was put back to unplayed after this hit was scored.
  if (held.rejectedCode === 'bout_not_started') return t(HELD_NOT_STARTED);
  if (held.rejectedCode === 'scored_before_reset') return t(HELD_BEFORE_RESET);
  // The bout was locked while the hit waited: a Reopen cures it.
  if (held.rejectedCode === 'match_locked') return t(HELD_LOCKED);
  // Ruling 242: the API's own code of a 403 that carries no other one.
  if (held.rejectedCode === 'FORBIDDEN') return t(HELD_NOT_ALLOWED);
  const survivor = held.rejectedCode === 'time_not_finished' && held.endScore?.survivor;
  if (survivor) return t(SURVIVOR_NOT_OVER);
  const press = HELD_PRESS.get(held.rejectedCode ?? '');
  if (press === START_NEXT_ROUND_FIRST && duels) return t(START_NEXT_DUEL_FIRST);
  if (press) return t(press);
  return kindOf(held) === 'lineup' ? t(LINEUP_REFUSED) : held.rejectedReason;
}

/** A refusal the pad knows by its `code`, or null. */
function codedRefusal(
  t: Translate,
  code: string | null,
  details: Record<string, unknown> | null,
): string | null {
  const whole = REFUSED_WHOLE.get(code ?? '');
  if (whole) return t(whole);
  switch (code) {
    case 'dependent_results_would_be_discarded':
      return counted(t, DEPENDENTS_ONE, DEPENDENTS_MANY, foughtCount(details));
    case 'forfeit_withdrew_fighter':
      return t(FORFEIT_BLOCKED);
    case 'swiss_later_round_already_drawn':
      return t(SWISS_AHEAD);
    case 'uncomplete_requires_organiser':
    case ORGANISER_DOOR:
      return t(ORGANISER_ONLY);
    case 'bout_not_started': // ruling 286: a call sent at once to a bout nobody started
      return t(NOT_STARTED);
    case 'event_results_frozen':
      // The Event is completed or archived: a result is a super admin's now.
      return t(EVENT_OVER);
    case 'event_archived':
      // The archived lock, on a pad write no ruling keeps open (the clock, a
      // reset, a forfeit). A 403, so without this case it read as "only an
      // organiser can do this": no organiser can, the Event is over.
      return t(EVENT_OVER);
    case 'account_cannot_score':
      // The three refusals about the PERSON (rulings 244, 245). A 403, so
      // without these cases each read as "only an organiser can do this".
      return t(ACCOUNT_CANNOT_SCORE);
    case 'staff_account_disabled':
      return t(PIN_DISABLED);
    case 'staff_role_not_allowed':
      return t(PIN_ROLE_CANNOT_SCORE);
    case 'level_at_time_unresolved':
      // The bout is level and the phase says play it out. `remedy` carries which
      // one; the server's own message names it in English, which is exactly what
      // this file exists to keep off a referee's tablet.
      return levelAtTime(t, details);
    case 'time_not_finished':
      // The OTHER level refusal, and it must not read like that one: the scores
      // are level but the time is not up, so there is nothing to play yet —
      // carry on fighting. No remedy is named because none applies.
      return t(TIME_NOT_FINISHED);
    default:
      return null;
  }
}

/**
 * The pad's own words for a refusal it knows by its code, or null. Never the
 * API's English `detail`, and no listener is told: for a sentence said later,
 * with nobody at the door (ruling 354).
 */
export function knownRefusal(failure: ApiFailure, t: Translate): string | null {
  return 'code' in failure ? codedRefusal(t, failure.code, failure.details) : null;
}

export function refusalMessage(
  failure: ApiFailure,
  t: Translate,
  fallbackKey: string,
): string | null {
  // The caller's own doing — nothing to say. Not reachable from the pad today,
  // which passes no signal, but the mapper is the place that knows it.
  if (failure.kind === 'aborted') return null;

  // The pad is offline-capable and `sw.js` turns a dead network into a
  // synthetic 503, so that IS the offline case rather than a server fault.
  // A genuine `network` failure only happens before the worker installs.
  if (failure.kind === 'network') return t(OFFLINE);
  // One 503 is the API's own: read-only mode is on, and the wifi is fine (ruling 335).
  if (failure.code === 'read_only_mode') return t(MAINTENANCE);
  if (failure.status === 503) return t(OFFLINE);

  // Nobody is signed in: the bout screen leaves for the sign-in screen (ruling
  // 342). Not the 401 of an organiser's door asked by a tablet whose PIN
  // session is alive: the API marks that one with a code, said below.
  if (failure.status === 401 && failure.code !== ORGANISER_DOOR) {
    tellSessionEnded();
    return t(SESSION_ENDED);
  }

  // A refusal about the PERSON goes to the bar too, which holds the account's
  // sign-out (ruling 311): a 403 with one of three codes.
  if (failure.status === 403) tellCallerRefusal(failure.code);

  const coded = codedRefusal(t, failure.code, failure.details);
  if (coded) return coded;

  // A 403 on one of these routes is always the same thing — the actor may act on
  // the bout but may not discard what a later one produced. Kept as a status
  // check as well as a code, because `authorizeMatchScoring` can refuse earlier
  // than the un-completion owner and never reaches a code at all.
  if (failure.status === 403) return t(ORGANISER_ONLY);

  // No words of the pad's own: the shared owner's. A throttled request is its sentence, a scrubbed
  // 5xx the caller's (503 is said above), and any other refusal the server's.
  return failureMessage(failure, t, t(fallbackKey));
}
