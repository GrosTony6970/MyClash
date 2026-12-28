/**
 * Dynamic origin for the schedule board's time axis — the mirror of
 * `compute-grid-end.ts`.
 *
 * The axis used to start at a hard `GRID_START_HOUR = 8`, and both converters
 * clamped anything earlier to slot 0 (`Math.max(0, …)`). A 07:30 gear-check
 * block therefore RENDERED at 08:00, and dragging anything near it wrote that
 * wrong time back — the operator's own configuration silently overruled.
 * Nothing floors a 07:30 block on the way in: the planner's day-start field
 * takes any `HH:MM`, and the generator seeds the day from it.
 *
 * So the origin is derived from the day's content, exactly as the end is. It
 * caps at the hour the day opens (`latestHour`; `DEFAULT_GRID_START_HOUR` for a
 * caller that names none), and it floors at midnight.
 *
 * Pure: no React, no I/O.
 */
import { hhmmToMinutes, minutesIntoDayInZone } from '@myclash/time';
import { DEFAULT_GRID_START_HOUR } from './schedule-grid-geometry';

/**
 * The hour the axis should begin at, given the earliest content on the day.
 *
 * `startMinutes` are minutes since local midnight, already resolved in the
 * event's timezone by the caller — this module never touches zones, the same
 * split `compute-grid-end.ts` uses for slots.
 *
 * An empty day keeps the default. Anything at or after the default hour keeps
 * the default too, so the common event never shifts. A board whose first hour the
 * organiser picks passes that hour as `latestHour`.
 */
export function computeGridStartHour(
  startMinutes: readonly number[],
  latestHour = DEFAULT_GRID_START_HOUR,
): number {
  let earliest = latestHour * 60;
  for (const minutes of startMinutes) {
    if (!Number.isFinite(minutes)) continue;
    if (minutes < earliest) earliest = minutes;
  }
  // Whole hours only: the ruler prints hourly labels, and a half-hour origin
  // would put every one of them on :30.
  return Math.max(0, Math.floor(earliest / 60));
}

/**
 * The first hour of a grid that draws `startsIso` (bouts or sessions, read on the Event's clock) and
 * bars that start at `barStarts` ("HH:MM", the Event's clock). Every schedule grid takes it from here:
 * `isoToSlot` puts anything earlier than the first hour on the first row, so a grid that forgets one
 * of its two kinds draws a 07:00 card at 08:00, and a gesture on it then saves 08:00.
 */
export function deriveStartHour(
  startsIso: readonly string[],
  barStarts: readonly string[],
  tz: string,
  latestHour = DEFAULT_GRID_START_HOUR,
): number {
  const starts = startsIso.map((iso) => minutesIntoDayInZone(iso, tz) ?? Number.NaN);
  return computeGridStartHour([...starts, ...barStarts.map(hhmmToMinutes)], latestHour);
}
