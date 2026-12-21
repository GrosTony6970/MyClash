/**
 * auto-assign-plan.ts — which units a run of auto-assign is about, and which duties it replaces.
 *
 * A unit whose first bout has started is out of the plan (ruling 1065): its referees are at work, and
 * nobody is proposed for it. So one question decides everywhere: `isReplaced(row)`, a duty auto-assign
 * wrote on a unit that still waits. The checker's commitments, the engine's workload and the write all
 * ask it. They used to ask three: a duty the worker had put on one bout of a Pool (0312) was replaced
 * by nobody and counted by nobody, so its referee was booked twice (hard rule 8).
 *
 * Pure: no I/O.
 */
import type { AssignmentBoardPool } from './assignment-board.service';
import { progressOf } from './crew-bouts';
import { unitIndex } from './event-commitments';

/**
 * Whether auto-assign staffs the unit: none of its bouts has started. A Pool with no bout yet waits; a
 * Swiss round or a bracket bout that is voided has nothing to referee.
 */
export const isPlanned = (unit: Pick<AssignmentBoardPool, 'kind' | 'matches'>): boolean =>
  progressOf(unit.matches) === 'waiting' &&
  ((unit.kind ?? 'pool') === 'pool' || unit.matches.some((bout) => bout.status !== 'voided'));

interface ReplaceableRow {
  pool_id: string | null;
  match_id: string | null;
  auto_assigned: boolean;
}

/** Whether a run replaces this duty: an automatic one, on a unit it staffs. Every other one is kept. */
export function replacedBy(
  units: readonly AssignmentBoardPool[],
): (row: ReplaceableRow) => boolean {
  const unitOf = unitIndex(units);
  return (row) => {
    const unit = row.auto_assigned ? unitOf(row) : null;
    return unit !== null && isPlanned(unit);
  };
}
