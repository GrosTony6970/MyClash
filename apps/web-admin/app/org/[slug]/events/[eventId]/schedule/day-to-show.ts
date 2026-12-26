import type { ScheduleChangeSummary } from '@myclash/types';

/**
 * The day the board shows after an Undo or a Redo (ruling 1860): the first day the plan moved on, or the
 * one on screen when the plan moved there too. Null: stay. Days are the Event's, in order.
 */
export function dayToShow(
  goesTo: ScheduleChangeSummary['goesTo'],
  board: {
    days: readonly string[];
    activeDay: string;
    dayOf: (instant: string) => string | null | undefined;
  },
): string | null {
  const moved = new Set([
    ...goesTo.dayIndexes.map((index) => board.days[index]),
    ...goesTo.starts.map(board.dayOf),
  ]);
  if (moved.has(board.activeDay)) return null;
  return board.days.find((day) => moved.has(day)) ?? null;
}
