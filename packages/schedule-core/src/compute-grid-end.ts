/**
 * Dynamic vertical extent for the schedule board: the visible axis goes to the end of the day
 * (`openUntil`, ruling 1878; DEFAULT_GRID_END_HOUR for a caller that names none) but grows to cover any
 * bar, block or break that runs later, rounded up to the next whole hour and clamped
 * to midnight. Returned as a slot index (08:00 = 0).
 *
 * Pure: no React, no I/O.
 */
import {
  DEFAULT_GRID_END_HOUR,
  DEFAULT_GRID_START_HOUR,
  SLOT_MINUTES,
  hhmmToSlot,
} from './schedule-grid-geometry';

const SLOTS_PER_HOUR = 60 / SLOT_MINUTES; // 12

/**
 * `startHour` is the axis origin — now derived per day (see
 * `compute-grid-start.ts`), so every slot here is measured from it. Passing
 * the default keeps the historical 08:00–20:00 window.
 */
export function computeGridEndSlot(input: {
  blockEndSlots: number[];
  breakEndSlots: number[];
  dayEndHHMM: string | null;
  startHour?: number;
  /** `HH:MM`: when the day closes. */
  openUntil?: string;
}): number {
  const startHour = input.startHour ?? DEFAULT_GRID_START_HOUR;
  const closing = hhmmToSlot(input.openUntil ?? `${DEFAULT_GRID_END_HOUR}:00`, startHour);
  const midnightSlot = ((24 - startHour) * 60) / SLOT_MINUTES;
  const dayEndSlot = input.dayEndHHMM ? hhmmToSlot(input.dayEndHHMM, startHour) : 0;
  const raw = Math.max(closing, dayEndSlot, ...input.blockEndSlots, ...input.breakEndSlots);
  const rounded = Math.ceil(raw / SLOTS_PER_HOUR) * SLOTS_PER_HOUR;
  return Math.min(rounded, midnightSlot);
}
