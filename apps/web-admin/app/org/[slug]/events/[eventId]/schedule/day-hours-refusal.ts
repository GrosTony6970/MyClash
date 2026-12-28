import { failureCode, type ApiFailure } from '@myclash/api-client';
import { DAY_HOURS_NOT_EMPTY_CODE, OUTSIDE_DAY_HOURS_CODE } from '@myclash/types/day-hours';

type Translate = (key: string, values?: Record<string, string>) => string;

/** What the new hours would leave outside on one day, as the API sends it. */
interface LeftOutside {
  dayIndex: number;
  bouts: number;
  bars: number;
  sessions: number;
  breaks: number;
}

const isLeftOutside = (value: unknown): value is LeftOutside =>
  typeof value === 'object' &&
  value !== null &&
  ['dayIndex', 'bouts', 'bars', 'sessions', 'breaks'].every(
    (key) => typeof (value as Record<string, unknown>)[key] === 'number',
  );

/**
 * Why the planner refused new hours, in the reader's language: what they would leave outside, by day
 * (ruling 1876). Null for any other failure, and for a body whose facts do not read.
 */
export function dayHoursRefusal(failure: ApiFailure, t: Translate): string | null {
  if (failureCode(failure) !== DAY_HOURS_NOT_EMPTY_CODE || failure.kind !== 'http') return null;
  const outside = failure.details?.['outside'];
  if (!Array.isArray(outside) || outside.length === 0 || !outside.every(isLeftOutside)) return null;
  const days = outside.map((day) => {
    const what = [
      day.bouts > 0 &&
        t('organizer.schedulePage.planner.hoursLeftBouts', { count: String(day.bouts) }),
      day.bars > 0 &&
        t('organizer.schedulePage.planner.hoursLeftBars', { count: String(day.bars) }),
      day.sessions > 0 &&
        t('organizer.schedulePage.planner.hoursLeftSessions', { count: String(day.sessions) }),
      day.breaks > 0 &&
        t('organizer.schedulePage.planner.hoursLeftBreaks', { count: String(day.breaks) }),
    ];
    return t('organizer.schedulePage.planner.hoursLeftDay', {
      n: String(day.dayIndex + 1),
      what: what.filter(Boolean).join(', '),
    });
  });
  return t('organizer.schedulePage.planner.hoursNotEmpty', { days: days.join('. ') });
}

/** The hours that would let a refused drop in: what "End this day at 20:00" sets, on that day only. */
export interface DayToExtend {
  dayIndex: number;
  start?: string;
  end?: string;
}

/** What to offer after a drop outside the hours of its day (ruling 1877); null for any other failure. */
export function dayToExtend(failure: ApiFailure): DayToExtend | null {
  if (failureCode(failure) !== OUTSIDE_DAY_HOURS_CODE || failure.kind !== 'http') return null;
  const { dayIndex, hours, hold } = (failure.details ?? {}) as {
    dayIndex?: unknown;
    hours?: { start?: unknown; end?: unknown };
    hold?: { start?: unknown; end?: unknown };
  };
  if (typeof dayIndex !== 'number') return null;
  const { start, end } = hold ?? {};
  const opens = typeof start === 'string' && start !== hours?.start ? { start } : {};
  const closes = typeof end === 'string' && end !== hours?.end ? { end } : {};
  const day = { dayIndex, ...opens, ...closes };
  return Object.keys(day).length > 1 ? day : null;
}
