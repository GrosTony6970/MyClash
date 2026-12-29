import { addDays, dayStartUtcIso, isIanaZone } from '@myclash/time';
import { isCalendarDay } from '@myclash/types';
import { z } from 'zod';

const logDay = z.iso.date().refine(isCalendarDay, 'Not a calendar day');

/**
 * The two days of a log's filter, for the Audit log and the Platform log. `timezone` is the
 * reader's own: both logs print their times on the reader's clock, so the days are read on it too.
 */
export const logDaysShape = {
  from: logDay.optional(),
  to: logDay.optional(),
  timezone: z.string().refine(isIanaZone, 'Not an IANA zone').optional(),
};

export interface LogDays {
  from?: string;
  to?: string;
  timezone?: string;
}

/** The instants of a log's filter: at or after `since`, and strictly before `before`. */
export interface LogWindow {
  since: string | null;
  before: string | null;
}

/** From the start of the first day to the END of the last one. With no zone, the days are UTC's. */
export function logWindow({ from, to, timezone = 'UTC' }: LogDays): LogWindow {
  const dayAfter = addDays(to, 1);
  return {
    since: from ? dayStartUtcIso(from, timezone) : null,
    before: dayAfter ? dayStartUtcIso(dayAfter, timezone) : null,
  };
}
