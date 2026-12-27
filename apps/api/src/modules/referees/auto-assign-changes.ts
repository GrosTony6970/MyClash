/**
 * auto-assign-changes.ts — what applying a run of auto-assign changes on the board: the rows that go and
 * come, the board as it would then be, and the plan an organiser is shown and says yes to.
 *
 * The plan says who takes each place, who goes, and why a place stays empty, unit by unit. Its key is a
 * hash of exactly that, with each unit's start: when a plan made later has another key, something moved,
 * and the yes was for another plan. A unit where nobody comes and nobody goes is not written: its rows
 * stay as they are.
 *
 * Pure: no I/O.
 */
import { createHash } from 'node:crypto';
import type { AssignmentResult } from '@myclash/rulesets/scheduling';
import type { AssignmentBoardPool } from './assignment-board.service';
import { boutsWritten, isPlanned, replacedBy } from './auto-assign-plan';
import { unitLabel } from './block-commitments';
import { progressOf } from './crew-bouts';
import { boutsOfUnit, boutsToFill, holdersOf, placesOf, type DutyRow } from './unit-places';

interface Slot {
  index: number;
  displayName: string | null;
  allowedSkillIds: string[];
}

export interface PlanBoard {
  units: readonly AssignmentBoardPool[];
  /** The Event's Pool and bout duties. */
  assignments: readonly DutyRow[];
  unitOf: (row: DutyRow) => AssignmentBoardPool | null;
  slotsOf: (unit: AssignmentBoardPool) => readonly Slot[];
  nameOf: (personId: string) => string;
}

/** A duty to write: on a whole Pool, or on one bout (`p_rows` of 0338). */
export interface AutoAssignRow {
  person_id: string;
  role: string;
  pool_id: string | null;
  match_id: string | null;
}

/** Somebody in a role. `name`: blank when none is known, the reader words it. */
export interface PlannedPerson {
  personId: string;
  name: string;
  role: string;
}

export interface PlannedPlace {
  slotIndex: number;
  /** The place's own name, null when it has none; and the roles it accepts, the first names it. */
  displayName: string | null;
  allowedSkillIds: string[];
  /** Who comes, and on which bouts; `bouts` is null for the whole unit. */
  takes: Array<PlannedPerson & { bouts: string[] | null }>;
  /** Who goes from the unit, said on the place they leave. */
  leaves: PlannedPerson[];
  /** Why nobody was found, by code, for a place that stays empty or incomplete; null for a full one. */
  empty: string[] | null;
  /** With `empty`: somebody holds it on some of its bouts, and nobody was found for the others. */
  isPartly: boolean;
}

export interface PlannedUnit {
  unitId: string;
  /** The Tournament and the unit, as the board names it. */
  unitName: string;
  start: string | null;
  /** Somebody who fights in the unit cannot be checked (ruling 1126). */
  uncheckedFighters: boolean;
  places: PlannedPlace[];
}

/** What is shown and said yes to: every unit the run staffs, whether it changes or not. */
export interface AutoAssignPlan {
  units: PlannedUnit[];
  /** Duties written by hand on these units: they stay. One per person, unit and role. */
  keptByHand: number;
  /** Units that have started, or are over: left alone (ruling 1065). */
  startedUnits: number;
}

export interface AutoAssignChanges {
  plan: AutoAssignPlan;
  key: string;
  /** What the write is sent (`replace_auto_referees`, 0338); both empty when nothing changes. */
  replacedRowIds: string[];
  rows: AutoAssignRow[];
  /** Every live bout of the units the run staffs: they must all still wait. */
  waitingMatchIds: string[];
  /** Every duty of the Event as it would then be; a new one has no id of the database. */
  after: DutyRow[];
}

const holderKey = (role: string | null, personId: string) => `${role ?? ''}\x00${personId}`;
const sameBouts = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((id) => b.includes(id));

/** The rows of one role as one text: two runs that write the same ones change nothing. */
const rowsText = (rows: readonly DutyRow[], role: string | null): string =>
  rows
    .filter((row) => row.role === role)
    .map((row) => `${row.person_id}|${row.pool_id ?? ''}|${row.match_id ?? ''}`)
    .sort()
    .join();

/** The proposals of a unit as rows. One that keeps its person keeps the id of the duty they had. */
function proposedRows(
  unit: AssignmentBoardPool,
  proposals: AssignmentResult['assignments'],
  kept: readonly DutyRow[],
  replaced: readonly DutyRow[],
): DutyRow[] {
  return proposals.flatMap((proposal) => {
    const { personId, role, slotIndex } = proposal;
    const had = replaced.find((row) => row.person_id === personId && row.role === role);
    return (boutsWritten(unit, proposal, { kept, proposals }) ?? [null]).map((matchId) => ({
      id: had?.id ?? `${unit.id}:${slotIndex}:preview`,
      person_id: personId,
      pool_id: matchId === null ? unit.id : null,
      match_id: matchId,
      role,
      status: 'preview',
      auto_assigned: true,
    }));
  });
}

/** Whoever holds a role on the whole Pool holds it bout by bout once another holder does (0336, 0338). */
function spreadOver(
  unit: AssignmentBoardPool,
  kept: readonly DutyRow[],
  written: readonly DutyRow[],
): DutyRow[] {
  const byBout = new Set(written.filter((row) => row.match_id !== null).map((row) => row.role));
  return kept.flatMap((row) => {
    if (row.pool_id === null || !byBout.has(row.role)) return [row];
    return boutsOfUnit(unit)
      .filter((id) => !kept.some((own) => own.match_id === id && own.role === row.role))
      .map((id) => ({ ...row, pool_id: null, match_id: id }));
  });
}

interface UnitChange {
  goes: DutyRow[];
  comes: DutyRow[];
  after: DutyRow[];
  /** Who holds the unit after and did not before, or not on the same bouts (`holderKey`). */
  arrivals: Set<string>;
  leavers: Array<{ role: string; personId: string }>;
}

function changeOf(
  unit: AssignmentBoardPool,
  duties: readonly DutyRow[],
  isReplaced: (row: DutyRow) => boolean,
  proposals: AssignmentResult['assignments'],
): UnitChange {
  const replaced = duties.filter(isReplaced);
  const kept = duties.filter((row) => !isReplaced(row));
  const proposed = proposedRows(unit, proposals, kept, replaced);
  // Role by role: a role whose rows are the ones it has already is not written again.
  const moved = (row: DutyRow) => rowsText(replaced, row.role) !== rowsText(proposed, row.role);
  const comes = proposed.filter(moved);
  const stays = replaced.filter((row) => !moved(row));
  const after = [...spreadOver(unit, kept, comes), ...stays, ...comes];

  const byKey = (rows: readonly DutyRow[]) =>
    new Map(holdersOf(unit, rows).map((h) => [holderKey(h.role, h.personId), h]));
  const before = byKey(duties);
  const then = byKey(after);
  const written = new Set(comes.map((row) => holderKey(row.role, row.person_id)));
  const arrivals = [...then].filter(([key, holder]) => {
    const had = before.get(key);
    return written.has(key) && !(had && sameBouts(had.matchIds, holder.matchIds));
  });
  const leavers = [...before].flatMap(([key, { role, personId }]) =>
    then.has(key) ? [] : [{ role, personId }],
  );
  // Nobody comes and nobody goes: the rows stay as they are.
  if (arrivals.length === 0 && leavers.length === 0) {
    return { goes: [], comes: [], after: [...duties], arrivals: new Set(), leavers: [] };
  }
  const goes = replaced.filter(moved);
  return { goes, comes, after, arrivals: new Set(arrivals.map(([key]) => key)), leavers };
}

/** Each place once the plan is applied: who comes, who goes, and why nobody was found. */
function plannedPlaces(
  unit: AssignmentBoardPool,
  slots: readonly Slot[],
  { after, arrivals, leavers }: UnitChange,
  missing: AssignmentResult['missing'],
  nameOf: PlanBoard['nameOf'],
): PlannedPlace[] {
  const held = placesOf(unit, slots, after);
  const reasons = [...missing];
  const all = boutsOfUnit(unit);
  const places = slots.map((slot): PlannedPlace => {
    const place = held.get(slot.index) ?? [];
    const takes = place.flatMap(({ personId, matchIds, rows }) => {
      const row = rows.find((r) => arrivals.has(holderKey(r.role, r.person_id)));
      if (!row) return [];
      const bouts = sameBouts(matchIds, all) ? null : matchIds;
      return [{ personId, name: nameOf(personId), role: row.role ?? '', bouts }];
    });
    const isOpen = place.length === 0 || boutsToFill(unit, place).length > 0;
    // The engine's word on this place, or on the one it filled in its stead (two assessors).
    const at = Math.max(
      reasons.findIndex((m) => m.slotIndex === slot.index),
      0,
    );
    return {
      slotIndex: slot.index,
      displayName: slot.displayName,
      allowedSkillIds: slot.allowedSkillIds,
      takes,
      leaves: [],
      empty: isOpen ? (reasons.splice(at, 1)[0]?.rejectionReasons ?? []) : null,
      isPartly: isOpen && place.length > 0,
    };
  });
  for (const { role, personId } of leavers) {
    const theirs = places.filter((place) => place.allowedSkillIds.includes(role));
    const place =
      theirs.find((p) => p.leaves.length === 0 && (p.takes.length > 0 || p.empty !== null)) ??
      theirs.at(-1) ??
      places.at(-1);
    place?.leaves.push({ personId, name: nameOf(personId), role });
  }
  return places;
}

const plannedUnit = (unit: AssignmentBoardPool, places: PlannedPlace[]): PlannedUnit => ({
  unitId: unit.id,
  unitName: unitLabel(unit),
  start: unit.scheduledStart,
  uncheckedFighters: unit.uncheckedFighters === true,
  places,
});

/** The key of a plan: what it promises, without the names, which may be corrected meanwhile. */
function keyOf(units: readonly PlannedUnit[]): string {
  const promised = units
    .map(({ unitId, start, places }) => [
      unitId,
      start,
      places.map(({ slotIndex, takes, leaves, empty }) => [
        slotIndex,
        takes.map(({ personId, role, bouts }) => [personId, role, bouts]),
        leaves.map(({ personId, role }) => [personId, role]),
        empty,
      ]),
    ])
    .sort(([a], [b]) => (String(a) < String(b) ? -1 : 1));
  return createHash('sha256').update(JSON.stringify(promised)).digest('hex');
}

export function autoAssignChanges(board: PlanBoard, result: AssignmentResult): AutoAssignChanges {
  const isReplaced = replacedBy(board.units);
  const dutiesOf = new Map<string, DutyRow[]>();
  for (const row of board.assignments) {
    const unitId = board.unitOf(row)?.id ?? '';
    dutiesOf.set(unitId, [...(dutiesOf.get(unitId) ?? []), row]);
  }
  const staffed = board.units.filter(isPlanned).map((unit) => {
    const duties = dutiesOf.get(unit.id) ?? [];
    const proposals = result.assignments.filter((a) => a.poolId === unit.id);
    const change = changeOf(unit, duties, isReplaced, proposals);
    const missing = result.missing.filter((m) => m.poolId === unit.id);
    const places = plannedPlaces(unit, board.slotsOf(unit), change, missing, board.nameOf);
    const byHand = duties.filter((row) => !isReplaced(row));
    return {
      unit,
      change,
      byHand: new Set(byHand.map((row) => holderKey(row.role, row.person_id))).size,
      planned: plannedUnit(unit, places),
    };
  });
  const ids = new Set(staffed.map(({ unit }) => unit.id));
  const units = staffed.map(({ planned }) => planned);
  return {
    plan: {
      units,
      keptByHand: staffed.reduce((sum, { byHand }) => sum + byHand, 0),
      startedUnits: board.units.filter((unit) => progressOf(unit.matches) !== 'waiting').length,
    },
    key: keyOf(units),
    replacedRowIds: staffed.flatMap(({ change }) => change.goes.map((row) => row.id)),
    rows: staffed.flatMap(({ change }) =>
      change.comes.map(({ person_id, role, pool_id, match_id }) => ({
        person_id,
        role: role ?? '',
        pool_id,
        match_id,
      })),
    ),
    waitingMatchIds: staffed.flatMap(({ unit }) =>
      unit.matches.filter((bout) => bout.status !== 'voided').map((bout) => bout.id),
    ),
    after: [
      ...board.assignments.filter((row) => !ids.has(board.unitOf(row)?.id ?? '')),
      ...staffed.flatMap(({ change }) => change.after),
    ],
  };
}
