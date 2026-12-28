/**
 * Pure placement helpers for tick-to-schedule. `chooseAutoPlacement` finds the
 * least-loaded lice and the next free start slot (floored at the day start).
 * `distributeGroups` spreads several groups (pools / rounds) across lices,
 * stacking when lices run out: each group lands after the running load of its
 * lice, so its `spanSlots` must be the time it takes (`slotsOfBouts`).
 *
 * Pure: no React, no I/O.
 */
import { matchSlotSpan } from './block-geometry';

/** The slots these bouts take one after the other. It was their number: right for 5-minute bouts only. */
export function slotsOfBouts(
  ids: readonly string[],
  bouts: ReadonlyArray<{ id: string; durationMinutes: number }>,
): number {
  const these = new Set(ids);
  return bouts.reduce(
    (slots, bout) => (these.has(bout.id) ? slots + matchSlotSpan(bout.durationMinutes) : slots),
    0,
  );
}

export interface LiceLoad {
  liceId: string;
  /** Slot at which this lice is next free (= day start when empty). */
  lastEndSlot: number;
}

export interface GroupToPlace {
  key: string;
  /** How many slots the group occupies on its lice. */
  spanSlots: number;
}

export function chooseAutoPlacement(
  loads: LiceLoad[],
  dayStartSlot: number,
): { liceId: string; startSlot: number } | null {
  if (loads.length === 0) return null;
  let best = loads[0]!;
  for (const l of loads) if (l.lastEndSlot < best.lastEndSlot) best = l;
  return { liceId: best.liceId, startSlot: Math.max(dayStartSlot, best.lastEndSlot) };
}

export function distributeGroups(input: {
  groups: GroupToPlace[];
  loads: LiceLoad[];
  dayStartSlot: number;
}): Array<{ key: string; liceId: string; startSlot: number }> {
  const work = input.loads.map((l) => ({ ...l }));
  const out: Array<{ key: string; liceId: string; startSlot: number }> = [];
  for (const g of input.groups) {
    const choice = chooseAutoPlacement(work, input.dayStartSlot);
    if (!choice) break;
    out.push({ key: g.key, liceId: choice.liceId, startSlot: choice.startSlot });
    const w = work.find((l) => l.liceId === choice.liceId)!;
    w.lastEndSlot = choice.startSlot + g.spanSlots;
  }
  return out;
}

/**
 * Where "Schedule selected" starts a group on an empty lice.
 *
 * This is a wall-clock time read directly into axis space. It used to be built
 * as `${activeDay}T09:00:00` — an ISO string with NO offset, which JS parses in
 * the BROWSER's zone — and then diffed against the event-zone day start. On a
 * browser east or west of the event the two disagreed by exactly the offset, so
 * every ticked group was POSTed at the wrong hour and the server stored it
 * there: a Paris event scheduled from New York landed at 15:00, not 09:00. The
 * grid axis is already event-local, so the slot for a wall-clock time needs no
 * timezone at all.
 *
 * It is the hour the day opens, or the end of the bars that follow each other from there: the
 * registration, the referees' meeting (UX U34). It was 09:00 on every day.
 */
export function batchStart(
  { start }: { start: string },
  bars: ReadonlyArray<{ startTime: string; endTime: string }>,
): string {
  // "HH:MM" sorts as text.
  let free = start;
  for (const bar of [...bars].sort((a, b) => a.startTime.localeCompare(b.startTime))) {
    if (bar.startTime <= free && bar.endTime > free) free = bar.endTime;
  }
  return free;
}
