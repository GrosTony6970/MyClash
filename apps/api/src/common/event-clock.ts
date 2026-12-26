import { BadRequestException, NotFoundException, type Logger } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { addDays, DEFAULT_EVENT_TIMEZONE, isIanaZone } from '@myclash/time';
import { databaseFailed } from './database-failed';

/**
 * An Event's clock: its first day and the zone its wall-clock times are read in. The one owner
 * of that read. Turning a programme bar's day and "HH:MM" into an instant (ruling 414) lives in
 * `@myclash/schedule-core` (`bar-clock.ts`, `barDay` / `barInstant`), so the schedule board reads
 * a bar as the API does; they are re-exported here for the API's callers. The programme lays,
 * moves and clears bouts with them; the next-bout end reads its bars with them; the live board
 * picks its day and bar with `eventZone` (`boardClock`).
 */
export { barDay, barInstant } from '@myclash/schedule-core';

/**
 * The zone an Event's wall-clock times are read in.
 *
 * A stored value that is not an IANA name reads in `DEFAULT_EVENT_TIMEZONE`, the fallback every
 * API reader uses, and says so through `unknownZone`. Luxon is not the check: it reads
 * `undefined`, `null`, `'local'` and `'system'` as the SERVER's zone.
 */
export function eventZone(timezone: unknown): { zone: string; unknownZone: boolean } {
  const zone = isIanaZone(timezone) ? (timezone as string) : DEFAULT_EVENT_TIMEZONE;
  return { zone, unknownZone: zone !== timezone };
}

/** The warning for an unknown zone. The zone is quoted as stored: only a hand edit puts one there. */
export function unknownZoneWarning(eventId: string, timezone: unknown): string {
  return `Event ${eventId}: unknown time zone ${JSON.stringify(timezone)}; days read in ${DEFAULT_EVENT_TIMEZONE}`;
}

/** How many days the Event runs: one with no last day, or a last day before the first. */
export async function readEventDays(db: SupabaseClient, eventId: string): Promise<number> {
  const { data, error } = await db
    .from('events')
    .select('start_date, end_date')
    .eq('id', eventId)
    .maybeSingle();
  if (error) throw databaseFailed('the read of events', error);
  const row = data as { start_date: string | null; end_date: string | null } | null;
  if (!row) throw new NotFoundException('Event not found');
  // Counted, never listed: a last day typed in year 9999 is a number, not three million dates.
  const day = (value: string | null) => Date.parse(value?.slice(0, 10) ?? '') / 86_400_000;
  const days = day(row.end_date) - day(row.start_date) + 1;
  return Number.isNaN(days) ? 1 : Math.max(1, days);
}

export interface EventClock {
  /** `YYYY-MM-DD`: day index 0 of the programme. */
  firstDay: string;
  zone: string;
}

/**
 * The Event's first day and zone, warning on `logger` when the stored zone is unknown.
 * A failed read answers through `databaseFailed`; a first day that is not a date is a 400; 404
 * when there is no such Event.
 */
export async function readEventClock(
  db: SupabaseClient,
  eventId: string,
  logger: Pick<Logger, 'warn'>,
): Promise<EventClock> {
  const { data, error } = await db
    .from('events')
    .select('start_date, timezone')
    .eq('id', eventId)
    .maybeSingle();
  if (error) throw databaseFailed('the read of events', error);
  const row = data as { start_date: string | null; timezone: unknown } | null;
  if (!row) throw new NotFoundException('Event not found');
  const firstDay = addDays(row.start_date?.slice(0, 10), 0);
  if (!firstDay) {
    throw new BadRequestException(`Event ${eventId} starts on "${row.start_date}", not a day`);
  }
  const { zone, unknownZone } = eventZone(row.timezone);
  if (unknownZone) logger.warn(unknownZoneWarning(eventId, row.timezone));
  return { firstDay, zone };
}
