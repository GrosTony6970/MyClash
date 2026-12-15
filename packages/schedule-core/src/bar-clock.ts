/**
 * A programme bar's day and minute as instants on the Event's clock (ruling 414). The one owner
 * of "a bar → instants": the API's programme lays, moves and clears bouts with it, the next-bout
 * end and the Pool bars read their bars with it, and the schedule board builds a bar's start and
 * end on it. The API reads the Event's first day and zone (`apps/api/src/common/event-clock.ts`,
 * which re-exports these two); this half is pure over `@myclash/time`.
 */
import { addDays, zonedToUtcIso } from '@myclash/time';

/** The calendar day of programme day `dayIndex`. A DST change moves the clock, never the date. */
export function barDay(firstDay: string, dayIndex: number): string | null {
  return addDays(firstDay, dayIndex);
}

/**
 * The instant of minute `minuteOfDay` of `day` on `zone`'s wall clock. A minute past midnight
 * (a day's run that went late) lands on the next day's clock, as the old `setHours(25, …)` did.
 * Null on a bad day or a negative minute.
 */
/**
 * The key of a Tournament's Pools bar of one pool round (S2 part 2, migration 0314): each round
 * has its own bar, so a Pool's span ends with its own round's bar, never with another's. A Pool
 * or a bar that names no round is round 1 (a page or a phone opened before the rounds).
 */
export function poolBarKey(tournamentId: string, round: number | null | undefined): string {
  return `${tournamentId}:${round ?? 1}`;
}

export function barInstant(day: string, minuteOfDay: number, zone: string): string | null {
  const onDay = addDays(day, Math.floor(minuteOfDay / 1440));
  const minute = minuteOfDay % 1440;
  const hhmm = `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
  return zonedToUtcIso(onDay, hhmm, zone);
}
