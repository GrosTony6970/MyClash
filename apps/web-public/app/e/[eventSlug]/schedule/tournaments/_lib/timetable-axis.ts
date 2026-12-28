/** The time axis of the public Tournament timetable. Pure: no reads. */

import { hhmmToMinutes, zonedDay } from '@myclash/time';
import { deriveStartHour, SLOT_MINUTES } from '@myclash/schedule-core';

/**
 * The hour of a day's slot 0: when the day opens, or the hour of the first thing the timetable draws on it
 * when that is earlier. A competition block has a bar of its own only when it is estimated.
 */
export function firstHourOf(
  day: { index: number; dayKey: string },
  opens: number,
  matches: ReadonlyArray<{ liceId: string | null; scheduledAt: string | null }>,
  programme: ReadonlyArray<{
    dayIndex: number;
    blockType: string;
    estimated?: boolean;
    startTime: string;
  }>,
  tz: string,
): number {
  return deriveStartHour(
    matches.flatMap((m) =>
      m.liceId && m.scheduledAt && zonedDay(m.scheduledAt, tz) === day.dayKey
        ? [m.scheduledAt]
        : [],
    ),
    programme
      .filter((p) => p.dayIndex === day.index && (p.blockType !== 'competition' || p.estimated))
      .map((p) => p.startTime),
    tz,
    opens,
  );
}

/** End slot for a break's HH:MM end, rounded UP, at least one slot past start. */
export function breakEndSlot(hhmm: string, startSlot: number, startHour: number): number {
  const endMin = hhmmToMinutes(hhmm) - startHour * 60;
  return Math.max(startSlot + 1, Math.max(0, Math.ceil(endMin / SLOT_MINUTES)));
}
