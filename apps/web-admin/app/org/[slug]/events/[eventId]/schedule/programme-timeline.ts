import { hhmmToMinutes } from '@myclash/time';
import type { ProgrammeBlock } from '@myclash/types';

/**
 * Client-side time layout for the Configure-schedule drawer. The
 * server-side `programme.service.ts` lays blocks out on "Generate
 * schedule"; these keep the times correct when a block is added or moved,
 * without a round-trip.
 */

export function minToTime(min: number): string {
  const clamped = Math.max(0, Math.min(min, 23 * 60 + 59));
  return `${String(Math.floor(clamped / 60)).padStart(2, '0')}:${String(clamped % 60).padStart(2, '0')}`;
}

/**
 * Start time for a new block appended to `dayIndex`: right after the day's
 * last block ends, or the day start when the day is empty.
 */
export function nextBlockStartTime(
  blocks: ProgrammeBlock[],
  dayIndex: number,
  dayStartTime: string,
): string {
  const day = blocks.filter((b) => b.dayIndex === dayIndex);
  const last = day[day.length - 1];
  return last ? last.endTime : dayStartTime;
}

/**
 * Re-flow one day's blocks (in their current array order) so they run
 * back-to-back, preserving each block's duration, anchored at the day's
 * earliest start (fallback `dayStartTime`). Blocks on other days are left
 * untouched; the array length + order are preserved.
 */
export function resequenceDay(
  blocks: ProgrammeBlock[],
  dayIndex: number,
  dayStartTime: string,
): ProgrammeBlock[] {
  const day = blocks.filter((b) => b.dayIndex === dayIndex);
  if (day.length === 0) return blocks;

  let cursor = Math.min(...day.map((b) => hhmmToMinutes(b.startTime)));
  if (!Number.isFinite(cursor)) cursor = hhmmToMinutes(dayStartTime);

  const next = new Map<string, { startTime: string; endTime: string }>();
  for (const b of day) {
    const duration = Math.max(0, hhmmToMinutes(b.endTime) - hhmmToMinutes(b.startTime));
    next.set(b.id, { startTime: minToTime(cursor), endTime: minToTime(cursor + duration) });
    cursor += duration;
  }

  return blocks.map((b) => {
    const t = next.get(b.id);
    return t ? { ...b, ...t } : b;
  });
}

/**
 * The day tab the drawer shows (quick win O6): the one the organiser picked, else today
 * when today has a tab (`todayIndex` counts from the Event's first day), else day 1.
 */
export function plannerDay(picked: number | null, todayIndex: number | null, days: number): number {
  if (picked !== null) return picked;
  return todayIndex !== null && todayIndex < days ? todayIndex : 0;
}
