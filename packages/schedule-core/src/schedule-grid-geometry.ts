/**
 * Shared time-axis geometry for the Schedule canvas — used by BOTH the
 * organizer admin schedule grid and the public event schedule timeline so
 * every surface agrees on slot math, column sizing and venue banding.
 *
 * The axis runs from `GRID_START_HOUR` in `SLOT_MINUTES` steps. The end of
 * the axis is dynamic (see `compute-grid-end.ts`); `DEFAULT_GRID_END_HOUR`
 * is the floor used when there's no later content.
 *
 * Pure: no React, no I/O. `slotToTime`/`isoToSlot` interpret the axis in the
 * EVENT's timezone (via @myclash/time), so the grid reads the same wall-clock
 * for any viewer regardless of their browser timezone.
 *
 * The axis counts what the CLOCK reads, as its ruler and its "HH:MM" bars do. On the
 * day the clocks change, a grid that opens before the change has an hour more, or
 * less, of clock time than has gone by: counted in elapsed time, every later bout sat
 * one hour off the ruler, and a drop saved one hour off.
 */

import { hhmmToMinutes, minutesIntoDayInZone, zonedDay, zoneOffsetMinutes } from '@myclash/time';

export const SLOT_MINUTES = 5;
/**
 * The axis origin for an ordinary event, and the cap on the derived one — see
 * `compute-grid-start.ts`. It is a DEFAULT, not a floor: a day whose earliest
 * block starts before it moves the origin back.
 */
export const DEFAULT_GRID_START_HOUR = 8;
/** @deprecated Prefer the derived origin; this is the default, not the axis. */
export const GRID_START_HOUR = DEFAULT_GRID_START_HOUR;
export const DEFAULT_GRID_END_HOUR = 20;
export const SLOT_HEIGHT_PX = 16;
// Vertical-zoom bounds for the rendered slot height (the slot math stays in
// 5-min units; only the pixel height scales).
export const SLOT_HEIGHT_MIN = 8;
export const SLOT_HEIGHT_MAX = 40;

/** Clamp a desired slot pixel-height into the zoom range (rounded). */
export function zoomToSlotHeight(px: number): number {
  return Math.max(SLOT_HEIGHT_MIN, Math.min(SLOT_HEIGHT_MAX, Math.round(px)));
}
// Header rows are taller than body rows so the venue + lice names read
// clearly. The lice header's sticky `top` offset must equal
// VENUE_HEADER_HEIGHT_PX so it sticks below the venue band on scroll.
export const VENUE_HEADER_HEIGHT_PX = 40;
export const LICE_HEADER_HEIGHT_PX = 40;
export const TIME_LABEL_COL_PX = 64;
export const MIN_LICE_COL_PX = 140;

// Moves/resizes land on a coarser 15-minute grid even though the axis is
// rendered in 5-minute slots — keeps existing data untouched while giving the
// operator clean :00/:15/:30/:45 drops.
export const SNAP_MINUTES = 15;
export const SNAP_SLOTS = SNAP_MINUTES / SLOT_MINUTES;

export function minutesToSlot(minutes: number): number {
  return Math.floor(minutes / SLOT_MINUTES);
}

/** Round a 5-min slot index to the nearest 15-min boundary (never negative). */
export function snapSlot(slot: number): number {
  return Math.max(0, Math.round(slot / SNAP_SLOTS) * SNAP_SLOTS);
}

/**
 * New START slot when dragging a block's TOP edge, with its END fixed: snap
 * the dragged slot to 15 min, then clamp into [0, end − 1] so the block keeps
 * at least one slot of height and never crosses its own end.
 */
export function resizeStartSlot(dragSlot: number, fixedEndSlot: number): number {
  return Math.min(snapSlot(dragSlot), fixedEndSlot - 1);
}

/** Slot index → UTC ISO instant, with the axis anchored at `startHour` in `tz`. */
export function slotToTime(
  slot: number,
  day: string,
  tz: string,
  startHour = GRID_START_HOUR,
): string {
  return axisMinutesToTime(slot * SLOT_MINUTES, day, tz, startHour);
}

/** What the clock reads where the axis starts, as if it were UTC, in epoch milliseconds. */
function axisClockMs(day: string, startHour: number): number {
  return Date.parse(`${day}T00:00:00Z`) + startHour * 3_600_000;
}

/**
 * UTC ISO instant → minutes after the axis start, exact: 10:07:10 is 127⅙
 * minutes after 08:00, and a start before the axis is negative.
 *
 * The board MOVES bouts by these and DRAWS them in `isoToSlot`'s 5-minute rows.
 * A slot floors, so packing in slots laid an 8-minute bout one row (five
 * minutes) before its neighbour, and the server refused the overlap.
 */
export function isoToAxisMinutes(
  iso: string,
  day: string,
  tz: string,
  startHour = GRID_START_HOUR,
): number {
  const at = Date.parse(iso);
  return (at - axisClockMs(day, startHour)) / 60_000 + zoneOffsetMinutes(at, tz);
}

const DAY_MS = 24 * 3_600_000;

/** Minutes after the axis start → UTC ISO instant; the exact inverse of
 *  `isoToAxisMinutes`, to the millisecond. A time the clocks skip, or pass twice,
 *  is the instant `zonedToUtcIso` gives: moved forward, or the earlier of the two. */
export function axisMinutesToTime(
  minutes: number,
  day: string,
  tz: string,
  startHour = GRID_START_HOUR,
): string {
  const clock = axisClockMs(day, startHour) + Math.round(minutes * 60_000);
  const before = zoneOffsetMinutes(clock - DAY_MS, tz);
  const after = zoneOffsetMinutes(clock + DAY_MS, tz);
  const early = clock - before * 60_000;
  const late = clock - after * 60_000;
  const isLate = zoneOffsetMinutes(early, tz) !== before && zoneOffsetMinutes(late, tz) === after;
  return new Date(isLate ? late : early).toISOString();
}

/** UTC ISO instant → slot index on the `tz` axis (clamped ≥ 0). */
export function isoToSlot(
  iso: string,
  day: string,
  tz: string,
  startHour = GRID_START_HOUR,
): number {
  const minutes = isoToAxisMinutes(iso, day, tz, startHour);
  if (Number.isFinite(minutes)) return Math.max(0, minutesToSlot(minutes));
  // No day yet: the clock alone.
  const min = minutesIntoDayInZone(iso, tz);
  return min === null ? 0 : Math.max(0, minutesToSlot(min - startHour * 60));
}

/** Slot index → "HH:MM" on the axis (e.g. slot 0 → "08:00"). */
export function slotToHHMM(slot: number, startHour = GRID_START_HOUR): string {
  const totalMin = startHour * 60 + slot * SLOT_MINUTES;
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/** Alias used for the grid's hourly ruler labels — same mapping as `slotToHHMM`. */
export const formatSlotTime = slotToHHMM;

/**
 * Current-time slot for the "now" line: the slot `nowIso` maps to on `day`'s
 * axis in the event zone, or null when the instant isn't on `day` (event zone)
 * or falls before the grid start hour. Pure — resolved entirely in `tz`, so the
 * line lands on the right row regardless of the viewer's browser timezone.
 */
export function nowSlotForDay(
  nowIso: string,
  day: string,
  tz: string,
  startHour = GRID_START_HOUR,
): number | null {
  if (zonedDay(nowIso, tz) !== day) return null;
  const min = minutesIntoDayInZone(nowIso, tz);
  if (min === null) return null;
  const slot = minutesToSlot(min - startHour * 60);
  return slot < 0 ? null : slot;
}

/** "HH:MM" → slot index on the axis; clamps times before the start hour to 0. */
export function hhmmToSlot(hhmm: string, startHour = GRID_START_HOUR): number {
  return Math.max(0, Math.floor((hhmmToMinutes(hhmm) - startHour * 60) / SLOT_MINUTES));
}

export interface VenueGroup {
  venueId: string | null;
  venueName: string | null;
  startIndex: number;
  span: number;
}

export interface VenueTint {
  backgroundColor: string;
  borderColor: string;
  color: string;
}

/**
 * Deterministic soft band color for a venue, derived from its id — there is no
 * venue color column, and a hash keeps the same hall the same hue everywhere on
 * the board (and across reloads) without a backend round-trip. `null` id → null
 * (the caller renders the neutral "No venue" style).
 */
export function venueColor(venueId: string | null): VenueTint | null {
  if (!venueId) return null;
  let hash = 0;
  for (let i = 0; i < venueId.length; i++) {
    hash = (hash * 31 + venueId.charCodeAt(i)) % 360;
  }
  const hue = ((hash % 360) + 360) % 360;
  return {
    backgroundColor: `hsl(${hue}, 70%, 92%)`,
    borderColor: `hsl(${hue}, 55%, 78%)`,
    color: `hsl(${hue}, 45%, 30%)`,
  };
}

/** Minimal shape `computeVenueGroups` reads — any `Lice` is assignable. */
export interface VenueCarrier {
  venues?: { id: string; name: string } | null;
}

/**
 * Group consecutive same-venue lice columns into header bands. Lice with no
 * venue render under a "No venue" header at their position (we don't
 * reorder — sortOrder still wins) so the operator's column layout stays
 * predictable.
 */
export function computeVenueGroups(lices: ReadonlyArray<VenueCarrier>): VenueGroup[] {
  const groups: VenueGroup[] = [];
  for (let i = 0; i < lices.length; i++) {
    const lice = lices[i]!;
    const id = lice.venues?.id ?? null;
    const name = lice.venues?.name ?? null;
    const previous = groups[groups.length - 1];
    if (previous && previous.venueId === id) {
      previous.span += 1;
    } else {
      groups.push({ venueId: id, venueName: name, startIndex: i, span: 1 });
    }
  }
  return groups;
}
