import { ConflictException, type Logger } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { BarName, SuggestConfig } from '@myclash/types';
import { OUTSIDE_DAY_HOURS_CODE } from '@myclash/types/day-hours';
import { hoursOfDay, hoursToHold, minutesOutside } from '@myclash/schedule-core';
import { dayIndexInZone, hhmmToMinutes, minutesIntoDayInZone } from '@myclash/time';
import { readEventClock, type EventClock } from '../../common/event-clock';
import { readProgrammeSheet } from '../programme/programme-sheet';

/**
 * Nothing is placed outside the hours of its day (rulings 1875 to 1878). Every door that puts a bout, a
 * bar or a Workshop session somewhere asks here, before it writes. The refusal is coded, with its facts
 * beside the English sentence: the board words it, and offers the hours that would hold it.
 *
 * The hours judge the plan, never the clock: a bout still fought after the end of the day is untouched.
 */

/** What is being placed: a bar by what names it, a bout by its id, a Workshop session. */
export type PlacedThing =
  | { kind: 'bar'; name: BarName | null }
  | { kind: 'bout'; matchId: string | null }
  | { kind: 'session' | 'break' };

interface Span {
  dayIndex: number;
  /** Minutes since midnight on the Event's clock; past 1440 for what ends after midnight. */
  startMin: number;
  endMin: number;
}
export interface PlacedSpan extends Span {
  thing: PlacedThing;
  /** Where it stands now. What is outside already may stay, or come nearer; it may not go further. */
  was?: Span;
}

/** `HH:MM` of a minute that may be past midnight. */
const clockOf = (min: number) =>
  `${String(Math.floor(min / 60) % 24).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

const NAMES = {
  bar: 'This bar',
  bout: 'This bout',
  session: 'This session',
  break: 'This break',
} as const;

/** Is it outside the hours of its day? */
export const isOutsideDay = (sheet: SuggestConfig, span: Span): boolean =>
  outsideBy(sheet, span) > 0;
const outsideBy = (sheet: SuggestConfig, span: Span) =>
  minutesOutside(span, hoursOfDay(sheet, span.dayIndex));

/** Does it go outside, or further outside than it is on that day? */
export function goesOutside(sheet: SuggestConfig, { was, ...span }: PlacedSpan): boolean {
  const before = was && was.dayIndex === span.dayIndex ? outsideBy(sheet, was) : 0;
  return outsideBy(sheet, span) > before;
}

/** The first span that goes outside its day, refused by its code; nothing when none does. */
export function assertInDayHours(sheet: SuggestConfig, spans: readonly PlacedSpan[]): void {
  const outside = spans.filter((span) => goesOutside(sheet, span));
  const [first] = outside;
  if (!first) return;
  const hours = hoursOfDay(sheet, first.dayIndex);
  const sameDay = outside.filter((span) => span.dayIndex === first.dayIndex);
  // One press must make room for all of them: a Pool dropped late has several bouts past the end.
  const hold = sameDay.reduce((held, span) => hoursToHold(span, held), hours);
  const [from, to] = [clockOf(first.startMin), clockOf(first.endMin)];
  throw new ConflictException({
    code: OUTSIDE_DAY_HOURS_CODE,
    message:
      `${NAMES[first.thing.kind]} would run from ${from} to ${to}, and day ${first.dayIndex + 1} runs ` +
      `from ${hours.start} to ${hours.end}. Nothing was moved. Change the hours of the day first.`,
    dayIndex: first.dayIndex,
    hours,
    hold,
    thing: first.thing,
    from,
    to,
    count: outside.length,
  });
}

/** Where an instant and a length fall in the Event's days; null for a time that cannot be read. */
export function spanOf(
  iso: string,
  minutes: number,
  thing: PlacedThing,
  { firstDay, zone }: EventClock,
): PlacedSpan | null {
  const dayIndex = dayIndexInZone(iso, firstDay, zone);
  const startMin = minutesIntoDayInZone(iso, zone);
  if (dayIndex === null || startMin === null) return null;
  return { dayIndex, startMin, endMin: startMin + minutes, thing };
}

/** When a Workshop session starts and ends; either is missing on one with no time yet. */
interface SessionTimes {
  startsAt?: string | null | undefined;
  endsAt?: string | null | undefined;
}

/**
 * A Workshop session inside the hours of its day (ruling 1878). One with no time yet is nowhere. The
 * board sends the times with every change, so `before` says where the session stands.
 */
export async function assertSessionInHours(
  db: SupabaseClient,
  eventId: string,
  times: SessionTimes,
  before: SessionTimes | null,
  logger: Pick<Logger, 'warn'>,
): Promise<void> {
  if (!times.startsAt || !times.endsAt) return;
  const { sheet, clock } = await readDayHours(db, eventId, logger);
  const placed = ({ startsAt, endsAt }: SessionTimes) => {
    if (!startsAt || !endsAt) return null;
    const minutes = (Date.parse(endsAt) - Date.parse(startsAt)) / 60_000;
    return spanOf(startsAt, minutes, { kind: 'session' }, clock);
  };
  const span = placed(times);
  const was = before && placed(before);
  if (span) assertInDayHours(sheet, [{ ...span, ...(was && { was }) }]);
}

/** The day and the `HH:MM` pair a bar or a break is stored with. */
export interface TimedOnDay {
  dayIndex: number;
  startTime: string;
  endTime: string;
}
export const spanOnDay = ({ dayIndex, startTime, endTime }: TimedOnDay): Span => ({
  dayIndex,
  startMin: hhmmToMinutes(startTime),
  endMin: hhmmToMinutes(endTime),
});

/** A break of the Workshops board, as it is about to be written, inside the hours of its day. */
export async function assertBreakInHours(
  db: SupabaseClient,
  eventId: string,
  moved: TimedOnDay,
  stored?: TimedOnDay,
): Promise<void> {
  const sheet = await readProgrammeSheet(db, eventId);
  const was = stored && spanOnDay(stored);
  assertInDayHours(sheet, [{ ...spanOnDay(moved), thing: { kind: 'break' }, ...(was && { was }) }]);
}

/** The two reads the rule needs, for a door that has not made them. */
export async function readDayHours(
  db: SupabaseClient,
  eventId: string,
  logger: Pick<Logger, 'warn'>,
): Promise<{ sheet: SuggestConfig; clock: EventClock }> {
  const [sheet, clock] = await Promise.all([
    readProgrammeSheet(db, eventId),
    readEventClock(db, eventId, logger),
  ]);
  return { sheet, clock };
}
