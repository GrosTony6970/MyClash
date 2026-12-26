/**
 * Vertical window for the public workshop grid.
 *
 * The organizer board reads its start/end hour from the operator's localStorage
 * (they have selectors for it); the public grid has no controls, so it derives
 * the window from the data instead. Pure — no React, no I/O — so it stays
 * testable apart from the loader that consumes it.
 */

import { computeGridEndSlot } from '@myclash/schedule-core';

/**
 * Vertical extent for one day: the 20:00 floor, grown to cover the latest block
 * or break and rounded up to a whole hour, clamped at midnight.
 *
 * This used to be a separate implementation, and the note here said not to
 * deduplicate it because `computeGridEndSlot` hardcoded 08:00 as the origin.
 * That is no longer true — it takes `startHour` — so the duplicate is gone.
 */
export function dayEndSlot(startHour: number, endSlots: ReadonlyArray<number>): number {
  return computeGridEndSlot({
    blockEndSlots: [...endSlots],
    breakEndSlots: [],
    dayEndHHMM: null,
    startHour,
  });
}
