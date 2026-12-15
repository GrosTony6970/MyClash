import { foldClock, type ClockMove, type ClockMoveType } from '@myclash/rules';
import type { RefereeMatchDurationInput, RefereeMatchEventInput } from './referee-stats';

/**
 * A refereed bout's active time (`referee-stats.ts`): the stored `duration_active_ms`, else the
 * clock's own fold over its rows.
 */
export function resolveDurationMs(input: RefereeMatchDurationInput): number {
  if (typeof input.durationActiveMs === 'number') return Math.max(0, input.durationActiveMs);
  return replayDuration(input.events ?? []);
}

/** The rows `foldClock` folds; a bout's other rows (`round_advance`, …) move no clock. */
const CLOCK_MOVES: ReadonlySet<string> = new Set<ClockMoveType>([
  'start',
  'halt',
  'resume',
  'end',
  'reopen',
  'reset_clock',
  'adjust_time',
  'reset_match',
  'level_resolution',
]);

/**
 * The clock's time from its rows, by the clock's own fold and in the clock's own order: by time,
 * then by sequence (`ClockService.getClockState`). A second fold here sorted by time alone, and a
 * press placed at the time of the row before it (a press sent late) could sort a Resume before
 * its Halt: the time that ran after it was lost.
 */
function replayDuration(events: RefereeMatchEventInput[]): number {
  const ordered = [...events].sort(
    (a, b) =>
      Date.parse(a.occurredAt) - Date.parse(b.occurredAt) || (a.sequence ?? 0) - (b.sequence ?? 0),
  );
  const moves = ordered.filter((event) => CLOCK_MOVES.has(event.type)) as ClockMove[];
  return foldClock(moves).activeMs;
}
