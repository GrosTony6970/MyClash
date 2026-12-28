import { hoursOfDay, type OpenHours } from '@myclash/schedule-core';
import type { SuggestConfig, TournamentLengths } from '@myclash/types';
import type { DayToExtend } from './day-hours-refusal';
import { TIME_PATTERN } from './sheet-box';

/**
 * A Tournament's own bout lengths on the planner sheet, as the planner edits
 * them (ADR-018). Pure, so the rules below have a test rather than living in a
 * change handler.
 */

/** Every number a Tournament's row can hold. */
export type TournamentField = Exclude<keyof TournamentLengths, 'tournamentId'>;

/** The four that are bout lengths: the row's length columns, in order. */
export type LengthField = Exclude<TournamentField, 'minRestMinutes'>;

export const LENGTH_FIELDS: readonly LengthField[] = [
  'poolMatchDurationMinutes',
  'swissMatchDurationMinutes',
  'eliminationMatchDurationMinutes',
  'finalsMatchDurationMinutes',
];

/** Every field a row can carry, for deciding whether a row says anything. */
const TOURNAMENT_FIELDS: readonly TournamentField[] = [...LENGTH_FIELDS, 'minRestMinutes'];

/**
 * The rows after one box on a Tournament's row changes. A number is kept —
 * including 0, which is a rest of none — and a blank box removes the field, so
 * the Tournament reads the Event's number again (ADR-018).
 *
 * One setter for every box: the rest behaves exactly as the four lengths do,
 * and a second copy pinned to one field would only be somewhere for the two to
 * drift apart.
 */
export function withTournamentField(
  rows: readonly TournamentLengths[],
  tournamentId: string,
  field: TournamentField,
  minutes: number | undefined,
): TournamentLengths[] {
  const hasRow = rows.some((row) => row.tournamentId === tournamentId);
  const base = hasRow ? rows : [...rows, { tournamentId }];
  return base.map((row) => (row.tournamentId === tournamentId ? set(row, field, minutes) : row));
}

function set(
  row: TournamentLengths,
  field: TournamentField,
  minutes: number | undefined,
): TournamentLengths {
  const { [field]: _previous, ...rest } = row;
  return minutes === undefined ? rest : { ...rest, [field]: minutes };
}

/**
 * The rows a saved sheet keeps. A row for a Tournament the Event no longer has
 * is ignored when lengths are read and dropped here, on the next save
 * (ADR-018). A row with every box blank says nothing, so it goes too.
 */
export function keepLiveRows(
  rows: readonly TournamentLengths[],
  knownTournamentIds: ReadonlySet<string>,
): TournamentLengths[] {
  return rows.filter(
    (row) =>
      knownTournamentIds.has(row.tournamentId) &&
      TOURNAMENT_FIELDS.some((field) => row[field] !== undefined),
  );
}

type DayRows = SuggestConfig['dayHours'];

/**
 * The days' own hours after a start or an end changes (ruling 1875). A blank one is the Event's again, and
 * a row with neither says nothing, so it goes.
 */
export function withDayHours(rows: DayRows, dayIndex: number, change: Partial<OpenHours>): DayRows {
  const { start, end } = { ...rows.find((row) => row.dayIndex === dayIndex), ...change };
  const others = rows.filter((row) => row.dayIndex !== dayIndex);
  if (start === undefined && end === undefined) return others;
  const row = {
    dayIndex,
    ...(start !== undefined && { start }),
    ...(end !== undefined && { end }),
  };
  return [...others, row].sort((a, b) => a.dayIndex - b.dayIndex);
}

const isTime = (hhmm: string) => new RegExp(TIME_PATTERN).test(hhmm);

/** Does every day end after it starts? The server refuses the whole sheet otherwise. A time still being
 *  typed is not judged here: its own box holds the save back. */
export function daysInOrder(sheet: SuggestConfig): boolean {
  const own = sheet.dayHours.map((row) => hoursOfDay(sheet, row.dayIndex));
  return [{ start: sheet.dayStartTime, end: sheet.dayEndTime }, ...own].every(
    ({ start, end }) => !isTime(start) || !isTime(end) || start < end,
  );
}

/** The part of the sheet that says how long the days are. */
type SheetHours = Pick<SuggestConfig, 'dayStartTime' | 'dayEndTime' | 'dayHours'>;

/**
 * Hours that hold both: each day from the earlier opening to the later closing. The server never refuses
 * them for what is planned, and what is planned next is judged by them: a day typed longer at its end and
 * shorter at its start is open to its new end at once.
 */
export function widestHours(a: SheetHours, b: SheetHours): SheetHours {
  const widest = (x: OpenHours, y: OpenHours): OpenHours => ({
    // "HH:MM" sorts as text.
    start: x.start < y.start ? x.start : y.start,
    end: x.end > y.end ? x.end : y.end,
  });
  const ofEvent = ({ dayStartTime: start, dayEndTime: end }: SheetHours) => ({ start, end });
  const { start, end } = widest(ofEvent(a), ofEvent(b));
  const days = new Set([...a.dayHours, ...b.dayHours].map((row) => row.dayIndex));
  const dayHours = [...days]
    .sort((x, y) => x - y)
    .map((day) => ({ dayIndex: day, ...widest(hoursOfDay(a, day), hoursOfDay(b, day)) }));
  return { dayStartTime: start, dayEndTime: end, dayHours };
}

/** These hours with one day longer: the Event itself, when it has no other day. */
export function longerHours(hours: SheetHours, day: DayToExtend, isOnlyDay: boolean): SheetHours {
  const { dayIndex, ...change } = day;
  const { dayStartTime, dayEndTime, dayHours } = hours;
  if (!isOnlyDay) {
    return { dayStartTime, dayEndTime, dayHours: withDayHours(dayHours, dayIndex, change) };
  }
  const { start, end } = { ...hoursOfDay(hours, dayIndex), ...change };
  return { dayStartTime: start, dayEndTime: end, dayHours: [] };
}
