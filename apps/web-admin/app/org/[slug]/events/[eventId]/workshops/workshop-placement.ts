/**
 * Conflict-aware placement for the workshop schedule board.
 *
 * Pure: no React/DOM. Workshops are placed on a single venue/area column;
 * overlapping workshops cascade DOWN, sliding past other workshops AND the
 * day's break bars (which are immovable obstacles). Co-located with the board
 * so it speaks the grid's 5-min slot vocabulary; lives apart so it's testable.
 */
import { slotToHHMM } from '@myclash/schedule-core';

export interface SlottedItem {
  id: string;
  slot: number;
  span: number;
  /** A cancelled session holds no room: it is never pushed, nor pushes (ruling 528). */
  cancelled?: boolean;
}

export interface Interval {
  slot: number;
  span: number;
}

export interface PlaceInput {
  /** Other workshop blocks in the target column (movable). */
  occupants: ReadonlyArray<SlottedItem>;
  /** The day's break bars — fixed, never moved. */
  obstacles: ReadonlyArray<Interval>;
  /** `resized`: an edge was pulled, so the block stays where it is, also over a break. */
  dropped: { span: number; resized?: boolean };
  dropSlot: number;
  /** Exclusive end-of-grid slot; pushes clamp to here. */
  gridEndSlot: number;
}

export interface PlaceResult {
  /** Where the dropped block lands. */
  slot: number;
  /** Occupants whose slot changed (caller PATCHes these). */
  shifted: Array<{ id: string; slot: number }>;
}

function overlaps(aSlot: number, aSpan: number, bSlot: number, bSpan: number): boolean {
  return aSlot < bSlot + bSpan && bSlot < aSlot + aSpan;
}

/** Lowest slot ≥ `from` where [slot, slot+span) clears every blocker; clamped to the grid end. */
function firstFree(
  from: number,
  span: number,
  blockers: ReadonlyArray<Interval>,
  gridEndSlot: number,
): number {
  let slot = Math.max(0, from);
  for (let guard = 0; guard < 1000; guard++) {
    let pushTo = -1;
    for (const b of blockers) {
      if (overlaps(slot, span, b.slot, b.span)) pushTo = Math.max(pushTo, b.slot + b.span);
    }
    if (pushTo < 0) break; // no overlap
    slot = pushTo;
  }
  if (slot + span > gridEndSlot) slot = Math.max(0, gridEndSlot - span);
  return slot;
}

/**
 * Place `dropped` at `dropSlot` (pushed past any break it lands on), then
 * cascade overlapping occupants downward, each clearing the dropped block,
 * the breaks, and the other occupants.
 *
 * Only what the drop touches moves: the occupants the dropped block lands on,
 * and those that a pushed one lands on. A session that overlapped the break or
 * another session before stays: the organiser did not touch it, and a move is
 * told to its people.
 */
export function placeWorkshopBlock(input: PlaceInput): PlaceResult {
  const { occupants, obstacles, dropped, dropSlot, gridEndSlot } = input;

  const placedSlot = dropped.resized
    ? dropSlot
    : firstFree(dropSlot, dropped.span, obstacles, gridEndSlot);

  const pushers: Interval[] = [{ slot: placedSlot, span: dropped.span }];
  const blockers: Interval[] = [...obstacles, ...pushers];
  const shifted: Array<{ id: string; slot: number }> = [];

  // A cancelled card stays where it is, and the dropped block may sit on it (ruling 528).
  const holdingRoom = occupants.filter((occ) => !occ.cancelled);
  for (const occ of [...holdingRoom].sort((a, b) => a.slot - b.slot)) {
    const pushed = pushers.some((b) => overlaps(occ.slot, occ.span, b.slot, b.span));
    const free = pushed ? firstFree(occ.slot, occ.span, blockers, gridEndSlot) : occ.slot;
    // No room before the end of the board: it stays, in red. Moved, it would overlap all the same.
    const fits = !blockers.some((b) => overlaps(free, occ.span, b.slot, b.span));
    const slot = pushed && fits ? free : occ.slot;
    if (slot !== occ.slot) {
      shifted.push({ id: occ.id, slot });
      pushers.push({ slot, span: occ.span });
    }
    blockers.push({ slot, span: occ.span });
  }

  return { slot: placedSlot, shifted };
}

export interface OverlapBlock {
  sessionId: string;
  columnKey: string;
  startSlot: number;
  endSlot: number;
  /** A cancelled session holds no room: it overlaps nothing (ruling 528). */
  cancelled?: boolean;
}

/** Session ids that overlap another block in the SAME column (drives the red highlight). */
export function findWorkshopOverlaps(blocks: ReadonlyArray<OverlapBlock>): Set<string> {
  const conflicting = new Set<string>();
  const holdingRoom = blocks.filter((block) => !block.cancelled);
  for (let i = 0; i < holdingRoom.length; i++) {
    for (let j = i + 1; j < holdingRoom.length; j++) {
      const a = holdingRoom[i]!;
      const b = holdingRoom[j]!;
      if (a.columnKey !== b.columnKey) continue;
      if (a.startSlot < b.endSlot && b.startSlot < a.endSlot) {
        conflicting.add(a.sessionId);
        conflicting.add(b.sessionId);
      }
    }
  }
  return conflicting;
}

/** Slot range → HH:MM start/end on the axis (for committing a break move/resize). Midnight is 23:59: the
 *  last time a break can end at. */
export function breakTimesFromSlots(
  startSlot: number,
  endSlot: number,
  startHour: number,
): { startTime: string; endTime: string } {
  const endTime = slotToHHMM(endSlot, startHour);
  return {
    startTime: slotToHHMM(startSlot, startHour),
    endTime: endTime >= '24:00' ? '23:59' : endTime,
  };
}
