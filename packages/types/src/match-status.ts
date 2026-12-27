/**
 * match-status.ts — what a `matches.status` value MEANS, in one place.
 *
 * The DB CHECK constraint (0001_init.sql) allows five values:
 * `scheduled | running | paused | completed | voided`. The string is
 * cheap to compare and that is exactly the problem: every surface that
 * wanted "is this piste fighting right now" wrote its own comparison,
 * and they did not agree.
 *
 * Three of them read `status === 'running'` and dropped a paused bout
 * off the screen mid-fight — a referee pausing for a doctor call made
 * the piste go dark on the spectator board. A fourth inferred liveness
 * from "the payload has a current match", which put merely SCHEDULED
 * bouts under a LIVE banner (see staff.service.ts getCurrentForLiceId).
 *
 * So the predicate lives here, in the dependency-free types package,
 * where the API, the pad, the public site and the admin can all reach
 * the same answer.
 */

/** `matches.status` — the five values the DB CHECK constraint allows. */
export type MatchStatus = 'scheduled' | 'running' | 'paused' | 'completed' | 'voided';

/** The statuses of a bout on the piste now, for a query. `isLiveStatus` is the test. */
export const LIVE_STATUSES = ['running', 'paused'] as const;

/**
 * Whether a match status means "happening on the piste right now".
 *
 * PAUSED IS LIVE. A paused bout still owns its piste, its referees and
 * its clock — the fighters are standing on the strip waiting to resume.
 * Treating it as not-live is what made pistes vanish from the boards
 * every time a referee called a halt.
 *
 * Deliberately takes a loose `string | null | undefined`: most callers
 * hold a status that came off a JSON payload as a bare string.
 */
export function isLiveStatus(status: string | null | undefined): boolean {
  return (LIVE_STATUSES as readonly unknown[]).includes(status);
}

/** The statuses of a bout that has started: being fought, halted, or over. */
export const STARTED_STATUSES = ['running', 'paused', 'completed'] as const;

/**
 * Whether a bout has started. It then keeps its piste and its time on the schedule: Generate, Reset
 * and every move by hand leave it where it is (ADR-020, ruling 1851). A voided bout has not:
 * nobody fights it.
 */
export function hasStartedStatus(status: string | null | undefined): boolean {
  return (STARTED_STATUSES as readonly unknown[]).includes(status);
}

/** Who a side of a bracket bout waits for: the winner or the loser of the bout `ref` ("R1P1"), or the
 *  seed `ref`. Each screen words it in its reader's language. */
export interface BoutSideSource {
  kind: 'winner_of' | 'loser_of' | 'seed';
  ref: string;
}

/** The `code` of the 409 that refuses to move a bout that has started; `count` says how many. */
export const BOUT_STARTED_CODE = 'bout_started';

/** The `code` of the 409 that refuses a bout on a piste already busy at that time. Its facts name the
 *  bouts and the piste by id, for a screen that has their names: `matchId` (null for a bout not made
 *  yet), `conflictingMatchId`, `liceId`, and `count`, how many overlaps the save would make. */
export const PISTE_BUSY_CODE = 'piste_busy';
