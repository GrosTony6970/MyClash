/**
 * The first duty a new name takes away, and who takes it (ADR-016, 2026-12-13), over the referee
 * board's loaded Event. `clashing-duties.ts` says which duties, `free-referee.ts` says who.
 *
 * One at a time: the caller writes the swap, then asks again on the Event as it then is, so a
 * referee is never given two duties at once by one check.
 *
 * Pure: no I/O.
 */
import type {
  RefereeAssignmentSettings,
  RefereeCandidate,
  RefereeEngineRules,
} from '@myclash/rulesets/scheduling';
import { checkAssignments } from '@myclash/rulesets/scheduling/referee-checker';
import type { AssignmentBoardPool } from './assignment-board.service';
import { clashingDuties, type Arrival, type ClashCause, type JudgedDuty } from './clashing-duties';
import { unitIndex, type BoardAssignmentRow } from './event-commitments';
import { freeReferee } from './free-referee';
import { priorAssignmentsFromRows } from './prior-assignments';

export interface ClashPlan {
  /** Every row of the duty that goes. */
  rowIds: string[];
  /** The Tournament and the unit, as the board names it. */
  unitName: string;
  cause: ClashCause;
  leaving: { personId: string; role: string };
  /**
   * Who takes it, with every duty row she holds in the Event as she was judged; 'started': the duty
   * is under way and stays as it is; null: nobody is free, and the place stays empty.
   */
  taking: { personId: string; dutyRowIds: string[] } | 'started' | null;
}

/** An existing duty as the board groups its rows (`existingDuties`). */
export interface BoardDuty extends Omit<JudgedDuty, 'verdict' | 'progress' | 'fights'> {
  id: string;
  /** The unit's data name (`unitLabel`). */
  label: string;
  unit: AssignmentBoardPool;
}

export interface ClashBoard {
  units: readonly AssignmentBoardPool[];
  assignments: readonly BoardAssignmentRow[];
  duties: readonly BoardDuty[];
  candidates: readonly RefereeCandidate[];
  settings: RefereeAssignmentSettings;
  rules: RefereeEngineRules;
}

/** Where the duty stands, from the bouts it covers: a voided bout is no bout. */
function progressOf(duty: BoardDuty): JudgedDuty['progress'] {
  const statuses = duty.unit.matches
    .filter((bout) => duty.target.matchIds.includes(bout.id) && bout.status !== 'voided')
    .map((bout) => bout.status ?? 'scheduled');
  if (statuses.every((status) => status === 'completed')) return 'over';
  return statuses.every((status) => status === 'scheduled') ? 'waiting' : 'started';
}

function judged(board: ClashBoard): Array<BoardDuty & JudgedDuty> {
  const { commitmentsByPerson, availabilityOf, switches } = board.rules;
  const commitments = [...commitmentsByPerson.values()].flat();
  const verdicts = checkAssignments(board.duties, commitments, availabilityOf, switches);
  return board.duties.map((duty) => ({
    ...duty,
    verdict: verdicts.get(duty.id)!,
    fights: new Set(
      (commitmentsByPerson.get(duty.personId) ?? []).flatMap((c) =>
        c.kind === 'fight' ? [c.matchId] : [],
      ),
    ),
    progress: progressOf(duty),
  }));
}

/** Who is already on this duty's bouts, or on the whole Pool's crew, whatever the role. */
function seatedOn(duty: BoardDuty, assignments: readonly BoardAssignmentRow[]): Set<string> {
  const onIt = assignments.filter(
    (row) =>
      row.pool_id === duty.unit.id ||
      (row.match_id !== null && duty.target.matchIds.includes(row.match_id)),
  );
  return new Set([duty.personId, ...onIt.map((row) => row.person_id)]);
}

function takerOf(duty: BoardDuty, board: ClashBoard): ClashPlan['taking'] {
  // The automatic duties count as much as the others: nobody replaces them here.
  const rows = board.assignments.map((row) => ({ ...row, auto_assigned: false }));
  const unitOf = unitIndex(board.units);
  const free = freeReferee({
    target: duty.target,
    label: duty.label,
    role: duty.target.role,
    candidates: board.candidates,
    seated: seatedOn(duty, board.assignments),
    settings: board.settings,
    rules: board.rules,
    elsewhere: priorAssignmentsFromRows(
      rows.filter((row) => unitOf(row)?.id !== duty.unit.id),
      board.units,
    ),
  });
  if (!free) return null;
  const own = board.assignments.filter((row) => row.person_id === free.personId);
  return { personId: free.personId, dutyRowIds: own.map((row) => row.id) };
}

/** The first clash not in `handled` (row ids already refused, or left in place); null: none left. */
export function firstClash(
  board: ClashBoard,
  arrivals: readonly Arrival[],
  handled: ReadonlySet<string>,
): ClashPlan | null {
  const clash = clashingDuties(judged(board), arrivals).find(
    (duty) => !duty.rowIds.some((id) => handled.has(id)),
  );
  if (!clash) return null;
  return {
    rowIds: clash.rowIds,
    unitName: clash.label,
    cause: clash.cause,
    leaving: { personId: clash.personId, role: clash.target.role },
    taking: clash.progress === 'started' ? 'started' : takerOf(clash, board),
  };
}
