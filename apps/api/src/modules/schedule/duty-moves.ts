/**
 * duty-moves.ts — did the bouts a referee still waits for MOVE? (operator ruling 1073). The ONE owner of
 * that question: the reminder of a duty under way (`workers/duty-alert-rings.ts`) and the message that a
 * duty moved (`workers/duty-move-notice.ts`) ask it.
 *
 * Paul has refereed five bouts of Pool 3, and the last five go from 11:30 to 15:00: they moved. Bout 6 is
 * fought, and bout 7 is planned eight minutes later: nothing moved, the Pool goes on. Bouts 6 and 9 change
 * places: nothing moved for Paul, whose next bout is still at 11:30. So the start they wait for is compared
 * with the start THOSE SAME bouts had before, never with the start of a bout that is over.
 */
import type { DutyStart } from './duty-starts';

/**
 * From how big a move a referee is told and called again, earlier or later: a ring often runs a few
 * minutes late.
 */
export const DUTY_MOVE_COUNTS_MS = 15 * 60_000;

/** When each bout of a duty is placed, by bout id; null: not placed. */
export type BoutStarts = Readonly<Record<string, string | null>>;

/** The earliest of these starts, compared as instants; null when none is placed. */
function earliest(starts: ReadonlyArray<string | null | undefined>): number | null {
  const placed = starts.flatMap((start) => (start ? [Date.parse(start)] : []));
  return placed.length > 0 ? Math.min(...placed) : null;
}

/** The bouts that still wait and that `before` knows. */
const knownIn = (before: BoutStarts, { waiting }: DutyStart): string[] =>
  waiting.filter((id) => Object.hasOwn(before, id));

/**
 * When the bouts that still wait began in `before`. The bouts of a Pool made again are new ones: until one
 * is fought, the start of the whole duty stands for them.
 */
function startIn(before: BoutStarts, duty: DutyStart): number | null {
  const known = knownIn(before, duty);
  const asked =
    known.length > 0 || duty.underWay ? known.map((id) => before[id]) : Object.values(before);
  return earliest(asked);
}

/** The same, as a date. */
export function startOf(before: BoutStarts, duty: DutyStart): string | null {
  const start = startIn(before, duty);
  return start === null ? null : new Date(start).toISOString();
}

/**
 * Did the bouts that still wait move by `DUTY_MOVE_COUNTS_MS` or more since `before`? A time taken away,
 * or given where there was none, is a move. A bout `before` does not know is no part of the answer: it was
 * given since, and nobody can say where it was.
 */
export function dutyMoved(before: BoutStarts, duty: DutyStart): boolean {
  const known = knownIn(before, duty);
  if (known.length === 0 && duty.underWay) return false;
  const was = startIn(before, duty);
  const now = earliest((known.length > 0 ? known : duty.waiting).map((id) => duty.boutStarts[id]));
  if (was === null || now === null) return was !== now;
  return Math.abs(now - was) >= DUTY_MOVE_COUNTS_MS;
}
