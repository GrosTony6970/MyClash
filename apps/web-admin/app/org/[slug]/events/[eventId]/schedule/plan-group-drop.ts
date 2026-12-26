import { boutsBeforeRest } from '@myclash/schedule-core';
import { hasStartedStatus } from '@myclash/types';
import { comparePoolBouts } from '@myclash/types/pool-bout-order';
import type { MinuteAssignment } from './block-geometry';
import type { PlaceableItem } from './placeable-item';
import { placeMultiWithShift } from './place-with-shift';
import {
  matchBelongsToDay,
  occupantsOnLice,
  sameMillisecond,
  waitingRunDropAt,
  type PlannableMatch,
} from './plan-match-drop';

/** A bout of a run that can be dropped as one. */
export interface GroupMatch extends PlannableMatch {
  poolId: string | null;
  tournamentId: string | null;
  matchNumberLabel: string | null;
}

/** The pauses of a run laid for the first time, in minutes: the planner's sheet has them. */
export interface RunPauses {
  gap: number;
  /** The one rest in the middle of a Pool. */
  restOf: (tournamentId: string) => number;
}

export interface GroupDropArgs {
  matches: readonly GroupMatch[];
  groupIds: ReadonlySet<string>;
  /** The piste and the minute of the axis the top left of the run is dropped on. */
  targetLiceId: string;
  atMinutes: number;
  /** The pistes on screen, from left to right. */
  liceIds: readonly string[];
  /** The whole run goes to the one piste, whatever its width: the run window's choice. */
  onOneLice?: boolean;
  day: string;
  tz: string;
  gridEndMinutes: number;
  minuteOf: (iso: string) => number;
  pauses: RunPauses;
}

export interface GroupDropPlan {
  /** Where each bout of the run goes, and each neighbour that had to move. */
  rows: MinuteAssignment[];
  /** The bouts of the run: the others in `rows` were pushed. */
  groupIds: ReadonlySet<string>;
  /** Something is not where it was. */
  moved: boolean;
}

/** One column of the run: its bouts in order, and where the first of them goes. */
interface Column {
  liceId: string;
  dropAt: number;
  dropped: PlaceableItem[];
}

/**
 * Where a dragged run goes: a Pool, a bracket round, a block of the Blocks view. A run that is on the
 * board keeps its shape: as many pistes side by side, and between two bouts the time there was, so
 * the rest of a Pool goes with it. One that is not, or not whole, is laid on the one piste from the
 * drop, with the pauses of the planner's sheet. A bout that has started stays (ruling 1851). Null when
 * all of them have. Pure.
 */
export function planGroupDrop(args: GroupDropArgs): GroupDropPlan | null {
  const run = args.matches.filter((m) => args.groupIds.has(m.id));
  const waiting = run.filter((m) => !hasStartedStatus(m.status));
  if (waiting.length === 0) return null;
  const groupIds = new Set(waiting.map((m) => m.id));
  const others = args.matches.filter((m) => !groupIds.has(m.id));
  const columns = keptColumns(args, run, waiting) ?? [freshColumn(args, run, waiting)];

  const rows = columns.flatMap(({ liceId, dropAt, dropped }): MinuteAssignment[] => {
    const items = occupantsOnLice({ ...args, matches: others, liceId, excludeId: '' });
    const { shifted } = placeMultiWithShift({
      items,
      dropped,
      dropAt,
      gridEnd: args.gridEndMinutes,
    });
    const wasAt = new Map(items.map((o) => [o.id, o.at]));
    return shifted
      .filter((s) => groupIds.has(s.id) || !sameMillisecond(s.at, wasAt.get(s.id)!))
      .map((s) => ({ id: s.id, liceId, atMinutes: s.at }));
  });
  const byId = new Map(waiting.map((m) => [m.id, m]));
  const moved = rows.some((row) => {
    const bout = byId.get(row.id);
    if (!bout?.scheduledAt || bout.liceId !== row.liceId) return true;
    return !sameMillisecond(args.minuteOf(bout.scheduledAt), row.atMinutes);
  });
  return { rows, groupIds, moved };
}

/**
 * The piste each piste of a run goes to when the run is dropped on one: its left piste to the target,
 * or as far right as the whole run still fits. One that is partly on a piste not on screen has no
 * shape to keep: all of it goes to the target.
 */
export function landingPistes(
  from: ReadonlySet<string>,
  targetLiceId: string,
  liceIds: readonly string[],
): Map<string, string> {
  const at = [...from].map((id) => liceIds.indexOf(id));
  if (from.size < 2 || at.includes(-1)) return new Map([...from].map((id) => [id, targetLiceId]));
  const first = Math.min(...at);
  const width = Math.max(...at) - first;
  const left = Math.min(liceIds.indexOf(targetLiceId), liceIds.length - 1 - width);
  return new Map([...from].map((id, i) => [id, liceIds[left + at[i]! - first]!]));
}

/** The run as it stands on the board, moved in one piece; null when it does not stand there whole. */
function keptColumns(
  args: GroupDropArgs,
  run: readonly GroupMatch[],
  waiting: readonly GroupMatch[],
): Column[] | null {
  const { day, tz, liceIds, targetLiceId, atMinutes, minuteOf } = args;
  const onDay = (m: GroupMatch) => m.scheduledAt && matchBelongsToDay(m.scheduledAt, day, tz);
  if (!waiting.every((m) => m.liceId && onDay(m))) return null;
  const from = new Set(waiting.map((m) => m.liceId!));
  if (from.size > 1 && args.onOneLice) return null;
  const landing = landingPistes(from, targetLiceId, liceIds);
  if (new Set(landing.values()).size < from.size) return null;
  const placed = run.filter(onDay);
  return [...landing].map(([liceId, target]) => {
    // On another piste, a bout of the run that has started does not come along, nor does its time. On
    // its own it is still there, and the others keep their distance across it.
    const shape = (m: GroupMatch) =>
      m.liceId === liceId && (target !== liceId || !hasStartedStatus(m.status));
    return {
      liceId: target,
      dropAt: waitingRunDropAt({
        run: placed,
        fromLiceId: liceId,
        targetLiceId: target,
        landing: new Set(landing.values()),
        atMinutes,
        minuteOf,
      }),
      dropped: spaced(placed.filter(shape), minuteOf),
    };
  });
}

/** The waiting bouts of `bouts`, each with the time their piste rested before it. */
function spaced(bouts: readonly GroupMatch[], minuteOf: (iso: string) => number): PlaceableItem[] {
  const inOrder = bouts
    .map((m) => ({ m, at: minuteOf(m.scheduledAt!) }))
    .sort((a, b) => a.at - b.at);
  const items: PlaceableItem[] = [];
  let free: number | null = null;
  let pause = 0;
  for (const { m, at } of inOrder) {
    if (free !== null) pause += Math.max(0, at - free);
    free = Math.max(free ?? at, at + m.durationMinutes);
    if (hasStartedStatus(m.status)) continue;
    items.push({
      id: m.id,
      at: 0,
      length: m.durationMinutes,
      pause: items.length === 0 ? 0 : pause,
    });
    pause = 0;
  }
  return items;
}

/** The run laid on the one piste in its order, with the sheet's gap, and its rest when it is one Pool:
 *  in the middle of the whole Pool, the bouts that have started included. */
function freshColumn(
  args: GroupDropArgs,
  run: readonly GroupMatch[],
  waiting: readonly GroupMatch[],
): Column {
  const inOrder = [...run].sort((a, b) => comparePoolBouts(a.matchNumberLabel, b.matchNumberLabel));
  const [first] = inOrder;
  const onePool = first!.poolId !== null && inOrder.every((m) => m.poolId === first!.poolId);
  const rest = onePool && first!.tournamentId ? args.pauses.restOf(first!.tournamentId) : 0;
  const restBefore = boutsBeforeRest(inOrder.length);
  const toLay = inOrder.filter((m) => waiting.includes(m));
  /** The rest comes after the bout before this one, or after a started one between the two. */
  const restsBefore = (i: number) =>
    inOrder.indexOf(toLay[i - 1]!) < restBefore && restBefore <= inOrder.indexOf(toLay[i]!);
  const { targetLiceId, atMinutes, minuteOf } = args;
  return {
    liceId: targetLiceId,
    dropAt: waitingRunDropAt({ run, targetLiceId, atMinutes, minuteOf }),
    dropped: toLay.map((m, i) => ({
      id: m.id,
      at: 0,
      length: m.durationMinutes,
      pause: i === 0 ? 0 : args.pauses.gap + (restsBefore(i) ? rest : 0),
    })),
  };
}
