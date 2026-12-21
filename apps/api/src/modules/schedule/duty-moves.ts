/**
 * duty-moves.ts — did the bouts a referee still waits for MOVE? (operator ruling 1073). The ONE owner of
 * that question: the reminder of a duty under way (`workers/duty-alert-rings.ts`) asks it.
 *
 * Paul has refereed five bouts of Pool 3, and the last five go from 11:30 to 15:00: they moved. Bout 6 is
 * fought, and bout 7 is planned eight minutes later: nothing moved, the Pool goes on. Bouts 6 and 9 change
 * places: nothing moved for Paul, whose next bout is still at 11:30. So the start they wait for is compared
 * with the start THOSE SAME bouts had before, never with the start of a bout that is over.
 */
import type { DutyStart } from './duty-starts';

/** From how big a move a referee is called again, earlier or later: a ring often runs a few minutes late. */
export const DUTY_MOVE_COUNTS_MS = 15 * 60_000;

/** When each bout of a duty is placed, by bout id; null: not placed. */
export type BoutStarts = Readonly<Record<string, string | null>>;

/** The earliest of these starts, compared as instants; null when none is placed. */
function earliest(starts: ReadonlyArray<string | null | undefined>): number | null {
  const placed = starts.flatMap((start) => (start ? [Date.parse(start)] : []));
  return placed.length > 0 ? Math.min(...placed) : null;
}

/**
 * Did the bouts that still wait move by `DUTY_MOVE_COUNTS_MS` or more since `before`? A time taken away,
 * or given where there was none, is a move. A bout `before` does not know is no part of the answer: it was
 * given since, and nobody can say where it was.
 */
export function dutyMoved(before: BoutStarts, { boutStarts, waiting }: DutyStart): boolean {
  const known = waiting.filter((id) => Object.hasOwn(before, id));
  const was = earliest(known.map((id) => before[id]));
  const now = earliest(known.map((id) => boutStarts[id]));
  if (was === null || now === null) return was !== now;
  return Math.abs(now - was) >= DUTY_MOVE_COUNTS_MS;
}
