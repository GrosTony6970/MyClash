/** The time axis of the public Tournament timetable. Pure: no reads. */

import { hhmmToMinutes, zonedDay } from '@myclash/time';
import { deriveStartHour, SLOT_MINUTES } from '@myclash/schedule-core';

/**
 * The hour of slot 0, the same for every day: of what the timetable draws. A competition block has a
 * bar of its own only when it is estimated.
 */
export function firstHourOf(
  matches: ReadonlyArray<{ liceId: string | null; scheduledAt: string | null }>,
  programme: ReadonlyArray<{
    dayIndex: number;
    blockType: string;
    estimated?: boolean;
    startTime: string;
  }>,
  days: ReadonlyArray<{ dayKey: string }>,
  tz: string,
): number {
  const dayKeys = new Set<string | null>(days.map((day) => day.dayKey));
  return deriveStartHour(
    matches.flatMap((m) =>
      m.liceId && m.scheduledAt && dayKeys.has(zonedDay(m.scheduledAt, tz)) ? [m.scheduledAt] : [],
    ),
    programme
      .filter((p) => days[p.dayIndex] && (p.blockType !== 'competition' || p.estimated))
      .map((p) => p.startTime),
    tz,
  );
}

/** End slot for a break's HH:MM end, rounded UP, at least one slot past start. */
export function breakEndSlot(hhmm: string, startSlot: number, startHour: number): number {
  const endMin = hhmmToMinutes(hhmm) - startHour * 60;
  return Math.max(startSlot + 1, Math.max(0, Math.ceil(endMin / SLOT_MINUTES)));
}
