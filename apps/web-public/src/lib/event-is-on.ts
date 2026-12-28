import { addDays, dayStartUtcIso } from '@myclash/time';

/** The hour an Event's last day ends, the morning after it (ruling 154; the API's `EVENT_CLOSING_HOUR`). */
const CLOSING_HOUR = 6;

/**
 * Is the Event on now? Running, and its last day not over: it completes by itself one day after that
 * (UX U10), and on the day in between nothing is live. With no date or zone to read, its status says.
 */
export function eventIsOn(
  event: { status?: string | null; end_date?: string | null; timezone?: string | null },
  now: Date = new Date(),
): boolean {
  if (event.status !== 'running') return false;
  const closingDay = addDays(event.end_date ?? null, 1);
  const closesAt = closingDay
    ? dayStartUtcIso(closingDay, event.timezone || 'Europe/Paris', CLOSING_HOUR)
    : null;
  return !closesAt || now < new Date(closesAt);
}
