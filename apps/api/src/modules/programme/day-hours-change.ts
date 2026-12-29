import { BadRequestException, ConflictException, type Logger } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { SuggestConfig } from '@myclash/types';
import { DAY_HOURS_NOT_EMPTY_CODE } from '@myclash/types/day-hours';
import { hoursInMinutes, hoursOfDay } from '@myclash/schedule-core';
import { hhmmToMinutes } from '@myclash/time';
import { databaseFailed, pagedReadOrFault } from '../../common/database-failed';
import { readEventClock, type EventClock } from '../../common/event-clock';
import { READ_PAGE } from '../../common/postgrest-in-list';
import { readEveryRowById } from '../../common/read-every-row-by-id';
import { isOutsideDay, spanOf, type PlacedSpan } from '../schedule/day-hours-guard';
import { resolveMatchLengths } from '../schedule/match-lengths';
import { plannedLengthOf } from '../schedule/planned-length';

/** What new hours would leave outside, on one day. */
export interface LeftOutside {
  dayIndex: number;
  bouts: number;
  bars: number;
  sessions: number;
  /** The breaks of the Workshops board. */
  breaks: number;
}

const sameHours = (a: SuggestConfig, b: SuggestConfig): boolean => {
  const key = ({ dayStartTime, dayEndTime, dayHours }: SuggestConfig) =>
    JSON.stringify([
      dayStartTime,
      dayEndTime,
      [...dayHours]
        .sort((x, y) => x.dayIndex - y.dayIndex)
        .map(({ dayIndex, start, end }) => [dayIndex, start, end]),
    ]);
  return key(a) === key(b);
};

function assertHoursReadable(sheet: SuggestConfig): void {
  const own = sheet.dayHours.map(({ dayIndex }) => hoursOfDay(sheet, dayIndex));
  const pairs = [{ start: sheet.dayStartTime, end: sheet.dayEndTime }, ...own];
  for (const hours of pairs) {
    const { startMin, endMin } = hoursInMinutes(hours);
    if (endMin <= startMin) {
      throw new BadRequestException(
        `A day must end after it starts (${hours.start}, ${hours.end})`,
      );
    }
  }
}

/** Every bar of the Event, or every break of its Workshops board: the two store their time alike. */
async function placedBars(
  db: SupabaseClient,
  eventId: string,
  table: 'event_programme_blocks' | 'workshop_breaks',
): Promise<PlacedSpan[]> {
  const { data, error } = await db
    .from(table)
    .select('day_index, start_time, end_time')
    .eq('event_id', eventId);
  if (error) throw databaseFailed(`the read of ${table}`, error);
  const rows = (data ?? []) as Array<{ day_index: number; start_time: string; end_time: string }>;
  return rows.map((bar) => ({
    dayIndex: bar.day_index,
    startMin: hhmmToMinutes(bar.start_time.slice(0, 5)),
    endMin: hhmmToMinutes(bar.end_time.slice(0, 5)),
    thing: table === 'workshop_breaks' ? { kind: 'break' } : { kind: 'bar', name: null },
  }));
}

/** Every bout of the Event that has a time, on its clock. */
async function placedBouts(
  db: SupabaseClient,
  eventId: string,
  sheet: SuggestConfig,
  clock: EventClock,
): Promise<PlacedSpan[]> {
  // Every one, page by page: a bout the read left out would be left outside with no word.
  const { rows } = await pagedReadOrFault('the read of matches', () =>
    readEveryRowById<{
      id: string;
      phase_id: string;
      scheduled_at: string;
      planned_duration_override_minutes: number | null;
    }>((after) => {
      const page = db
        .from('matches')
        .select(
          'id, phase_id, scheduled_at, planned_duration_override_minutes, phases!inner(tournaments!inner(event_id))',
        )
        .eq('phases.tournaments.event_id', eventId)
        .not('scheduled_at', 'is', null)
        .neq('status', 'voided')
        .order('id')
        .limit(READ_PAGE);
      return (after === undefined ? page : page.gt('id', after)) as never;
    }),
  );
  const bouts = rows.map((row) => ({
    id: row.id,
    phaseId: row.phase_id,
    plannedDurationOverrideMinutes: row.planned_duration_override_minutes,
    scheduledAt: row.scheduled_at,
  }));
  const lengths = await resolveMatchLengths(db, eventId, bouts, sheet);
  return bouts.flatMap(({ id, scheduledAt }) => {
    const thing = { kind: 'bout', matchId: id } as const;
    return spanOf(scheduledAt, plannedLengthOf(lengths, id), thing, clock) ?? [];
  });
}

/** Every Workshop session of the Event that has a time and will be held. */
async function placedSessions(
  db: SupabaseClient,
  eventId: string,
  clock: EventClock,
): Promise<PlacedSpan[]> {
  const { data, error } = await db
    .from('workshop_sessions')
    .select('starts_at, ends_at, workshops!inner(event_id)')
    .eq('workshops.event_id', eventId)
    .not('starts_at', 'is', null)
    .not('ends_at', 'is', null)
    .neq('status', 'cancelled');
  if (error) throw databaseFailed('the read of workshop_sessions', error);
  const rows = (data ?? []) as unknown as Array<{ starts_at: string; ends_at: string }>;
  return rows.flatMap(({ starts_at: from, ends_at: to }) => {
    const minutes = (Date.parse(to) - Date.parse(from)) / 60_000;
    return spanOf(from, minutes, { kind: 'session' }, clock) ?? [];
  });
}

/**
 * New hours that would leave something outside are refused, with what is there by day (ruling 1876).
 * Only what the CHANGE leaves out counts: a bout already past the end, because its length was changed
 * since, must not lock the hours for ever.
 *
 * THE RACE, accepted: a bout dropped at the end of the day between these reads and the save stays
 * outside. The calendars grow to show it, so it is never hidden.
 */
export async function assertHoursLeaveNothingOut(
  db: SupabaseClient,
  eventId: string,
  stored: SuggestConfig,
  next: SuggestConfig,
  logger: Pick<Logger, 'warn'>,
): Promise<void> {
  assertHoursReadable(next);
  if (sameHours(stored, next)) return;
  const clock = await readEventClock(db, eventId, logger);
  const placed = await Promise.all([
    placedBars(db, eventId, 'event_programme_blocks'),
    placedBars(db, eventId, 'workshop_breaks'),
    placedBouts(db, eventId, stored, clock),
    placedSessions(db, eventId, clock),
  ]);
  const left = placed
    .flat()
    .filter((span) => isOutsideDay(next, span) && !isOutsideDay(stored, span));
  if (left.length === 0) return;

  const days = new Map<number, LeftOutside>();
  for (const { dayIndex, thing } of left) {
    const day = days.get(dayIndex) ?? { dayIndex, bouts: 0, bars: 0, sessions: 0, breaks: 0 };
    day[`${thing.kind}s`] += 1;
    days.set(dayIndex, day);
  }
  const outside = [...days.values()].sort((a, b) => a.dayIndex - b.dayIndex);
  throw new ConflictException({
    code: DAY_HOURS_NOT_EMPTY_CODE,
    message:
      'The new hours would leave something outside: ' +
      outside
        .map(
          (d) =>
            `day ${d.dayIndex + 1}: ${d.bouts} bouts, ${d.bars} bars, ${d.sessions} sessions, ${d.breaks} breaks`,
        )
        .join('; ') +
      '. Move these first. The hours were not changed.',
    outside,
  });
}
