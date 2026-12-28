/**
 * piste-day.ts — the day of a piste, in the Event's zone. The ONE owner of its edge, for the screens of the hall
 * (`schedule/piste-next.ts`) and for the alerts (`workers/read-piste-queue.ts`).
 *
 * An evening ends at the closing hour of ruling 154, not at midnight: the bronze bout planned at 00:05 follows
 * the final of 23:50, on both. A CALENDAR day (a date in words, the days of the programme) is `zonedDay`'s.
 */
import { addDays, dayStartUtcIso, hhmmToMinutes, utcToZonedParts } from '@myclash/time';
import { EVENT_CLOSING_HOUR } from './event-open-window';

/** The day a piste is on at this moment, and whether midnight is past on it. */
function partsAt(iso: string, zone: string): { day: string; pastMidnight: boolean } {
  const parts = utcToZonedParts(iso, zone);
  if (!parts) throw new Error(`no day at ${iso} in ${zone}`);
  const pastMidnight = hhmmToMinutes(parts.hhmm) < EVENT_CLOSING_HOUR * 60;
  return { day: pastMidnight ? addDays(parts.day, -1)! : parts.day, pastMidnight };
}

/** The day a piste is on at this moment, or the one a bout planned then belongs to. */
export const pisteDayAt = (iso: string, zone: string): string => partsAt(iso, zone).day;

/** Is this the night at the end of a piste's day: midnight is past, and its day is not over? */
export const isPastMidnight = (iso: string, zone: string): boolean =>
  partsAt(iso, zone).pastMidnight;

/** The instants a piste's day runs between, `end` not in it: 23 or 25 hours when the clocks change. */
export function pisteDayWindow(day: string, zone: string): { start: string; end: string } {
  const start = dayStartUtcIso(day, zone, EVENT_CLOSING_HOUR);
  const end = dayStartUtcIso(addDays(day, 1) ?? '', zone, EVENT_CLOSING_HOUR);
  if (!start || !end) throw new Error(`no such day of a piste: ${day} in ${zone}`);
  return { start, end };
}
