/**
 * auto-assign-plan.ts — which units a run of auto-assign is about, and which duties it replaces.
 *
 * A unit whose first bout has started is out of the plan (ruling 1065): its referees are at work, and
 * nobody is proposed for it. So one question decides everywhere: `isReplaced(row)`, a duty auto-assign
 * wrote on a unit that still waits. The checker's commitments, the engine's workload and the write all
 * ask it. They used to ask three: a duty the worker had put on one bout of a Pool (0312) was replaced
 * by nobody and counted by nobody, so its referee was booked twice (hard rule 8).
 *
 * What is to fill is a place, not a role (`unit-places.ts`): two people who share the bouts of one place
 * hold one place, and the bouts nobody has in a place are the only ones proposed for it.
 *
 * Pure: no I/O.
 */
import type { AssignmentBoardPool } from './assignment-board.service';
import { isOnVoidedBout, progressOf } from './crew-bouts';
import { unitIndex } from './event-commitments';
import { boutsOfUnit, boutsToFill, placesOf, type DutyRow } from './unit-places';

type Unit = Pick<AssignmentBoardPool, 'kind' | 'matches'>;

/** Whether the unit has something to referee: a Swiss round or a bracket bout that is voided has not. A
 *  Pool with no bout yet has. */
export const hasPlaces = (unit: Unit): boolean =>
  (unit.kind ?? 'pool') === 'pool' || unit.matches.some((bout) => bout.status !== 'voided');

/** Whether auto-assign staffs the unit: none of its bouts has started. */
export const isPlanned = (unit: Unit): boolean =>
  progressOf(unit.matches) === 'waiting' && hasPlaces(unit);

/** One place of a unit to fill, on these of its bouts; null: the whole unit. */
export interface OpenPlace<Slot> {
  slot: Slot;
  matchIds: string[] | null;
}

/**
 * The places of a unit nobody keeps, and the empty bouts of one somebody keeps on the others: Marc
 * holds seven bouts of ten by hand, and is never replaced. `kept`: the unit's duties a run keeps.
 */
export function openPlaces<Slot extends { index: number; allowedSkillIds: readonly string[] }>(
  unit: AssignmentBoardPool,
  slots: readonly Slot[],
  kept: readonly DutyRow[],
): Array<OpenPlace<Slot>> {
  const places = placesOf(unit, slots, kept);
  return slots.flatMap((slot): Array<OpenPlace<Slot>> => {
    const place = places.get(slot.index) ?? [];
    if (place.length === 0) return [{ slot, matchIds: null }];
    const empty = boutsToFill(unit, place);
    return empty.length > 0 ? [{ slot, matchIds: empty }] : [];
  });
}

/** A proposal of the engine: on the whole unit, or on `matchIds` alone. */
interface Proposal {
  role: string;
  matchIds?: readonly string[];
}

/**
 * The bouts a proposal is written on, one row each; null: one row on the whole Pool. A bout's row hides
 * the Pool's of its role (`winningAssignmentRows`), so a role is held in one of the two ways on a
 * Pool: bout by bout as soon as one of its holders is.
 */
export function boutsWritten(
  unit: AssignmentBoardPool,
  proposal: Proposal,
  others: { kept: readonly DutyRow[]; proposals: readonly Proposal[] },
): readonly string[] | null {
  const byBout =
    (unit.kind ?? 'pool') !== 'pool' ||
    others.proposals.some(({ role, matchIds }) => role === proposal.role && matchIds) ||
    others.kept.some(
      (row) => row.role === proposal.role && row.match_id !== null && !isOnVoidedBout(unit, row),
    );
  return byBout ? (proposal.matchIds ?? boutsOfUnit(unit)) : null;
}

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
