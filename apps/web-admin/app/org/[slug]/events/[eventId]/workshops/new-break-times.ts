import { minutesOutside, type OpenHours } from '@myclash/schedule-core';
import { hhmmToMinutes } from '@myclash/time';

/** When a new break of the Workshops board is: at noon, or when the day opens on one that has no noon. */
export function newBreakTimes(hours: OpenHours): { startTime: string; endTime: string } {
  const atNoon = { startMin: 12 * 60, endMin: 13 * 60 };
  if (minutesOutside(atNoon, hours) === 0) return { startTime: '12:00', endTime: '13:00' };
  const end = Math.min(hhmmToMinutes(hours.start) + 60, hhmmToMinutes(hours.end));
  const hhmm = `${String(Math.floor(end / 60)).padStart(2, '0')}:${String(end % 60).padStart(2, '0')}`;
  return { startTime: hours.start, endTime: hhmm };
}
