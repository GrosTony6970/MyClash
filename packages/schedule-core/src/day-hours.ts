/**
 * The hours of each day of an Event (rulings 1875 to 1878): the calendars show them, and nothing is
 * placed outside them. The Event has one pair, and a day may have its own. Pure: no zone, no I/O; a
 * caller hands in minutes since midnight on the Event's clock.
 */
import { hhmmToMinutes } from '@myclash/time';

/** The hours of one day, where they are not the Event's. Its day is an index, as a bar's. */
export interface DayHours {
  dayIndex: number;
  /** `HH:MM`, on the Event's clock. */
  start: string;
  end: string;
}

/** The part of the planner's sheet that says how long each day is. */
export interface DayHoursSheet {
  dayStartTime: string;
  dayEndTime: string;
  dayHours: readonly DayHours[];
}

/** 23:59 is the last time a bar can end at (a `TIME` column holds no 24:00): it means midnight. */
const LAST_MINUTE = 23 * 60 + 59;
const DAY_MINUTES = 24 * 60;

/** The hours of a day: its own, else the Event's. */
export function hoursOfDay(sheet: DayHoursSheet, dayIndex: number): Omit<DayHours, 'dayIndex'> {
  const own = sheet.dayHours.find((day) => day.dayIndex === dayIndex);
  return own
    ? { start: own.start, end: own.end }
    : { start: sheet.dayStartTime, end: sheet.dayEndTime };
}

/** The same in minutes since midnight, a day that ends at 23:59 ending at midnight. */
export function hoursInMinutes(hours: Omit<DayHours, 'dayIndex'>): {
  startMin: number;
  endMin: number;
} {
  const endMin = hhmmToMinutes(hours.end);
  return {
    startMin: hhmmToMinutes(hours.start),
    endMin: endMin === LAST_MINUTE ? DAY_MINUTES : endMin,
  };
}

/**
 * How many minutes of something are outside the hours of its day; 0 when it is inside. Its END counts: a
 * bout of eight minutes at 18:55 is past a day that ends at 19:00. What ends past midnight ends past
 * 24:00 here (`startMin` plus its length), never early the next day. A day open to midnight has no end
 * of its own: what starts on it may end after midnight, as an evening Workshop does.
 */
export function minutesOutside(
  span: { startMin: number; endMin: number },
  hours: Omit<DayHours, 'dayIndex'>,
): number {
  const { startMin, endMin } = hoursInMinutes(hours);
  const late = endMin === DAY_MINUTES ? 0 : Math.max(0, span.endMin - endMin);
  return Math.max(0, startMin - span.startMin) + late;
}

/** The whole hour that would hold it: what "End this day at 20:00" offers. */
export function hoursToHold(
  span: { startMin: number; endMin: number },
  hours: Omit<DayHours, 'dayIndex'>,
): Omit<DayHours, 'dayIndex'> {
  const hhmm = (minutes: number) =>
    minutes >= DAY_MINUTES ? '23:59' : `${String(minutes / 60).padStart(2, '0')}:00`;
  const { startMin, endMin } = hoursInMinutes(hours);
  return {
    start: span.startMin < startMin ? hhmm(Math.floor(span.startMin / 60) * 60) : hours.start,
    end: span.endMin > endMin ? hhmm(Math.ceil(span.endMin / 60) * 60) : hours.end,
  };
}
