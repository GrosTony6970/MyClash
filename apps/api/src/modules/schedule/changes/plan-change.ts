/**
 * What one change did to the plan of an Event: each bar and each bout that differs, where it was and
 * where it is. The rows `schedule_changes` holds and `apply_schedule_change` reads (migration 0357).
 */

/** What the person did, for the words of the Undo button. */
export type ScheduleChangeKind =
  | 'place'
  | 'free'
  | 'run'
  | 'group'
  | 'delay'
  | 'add_bar'
  | 'edit_bar'
  | 'delete_bar'
  | 'save_programme'
  | 'generate'
  | 'reset';

export type PlanRow = Record<string, unknown> & { id: string };
/** The columns of a row but its id; null: the row was not there. */
export type PlanSide = Record<string, unknown> | null;
export interface RowChange {
  id: string;
  from: PlanSide;
  to: PlanSide;
}

/** Everything of the plan that an Undo puts back. */
export interface Plan {
  bars: PlanRow[];
  bouts: PlanRow[];
}
export interface PlanChange {
  bars: RowChange[];
  bouts: RowChange[];
}

const sideOf = (row: PlanRow | undefined): PlanSide => {
  if (!row) return null;
  const { id: _id, ...columns } = row;
  return columns;
};

/** Two reads of one row, or two recorded sides of it: the same columns, whatever their order. */
function same(a: PlanSide, b: PlanSide): boolean {
  if (a === null || b === null) return a === b;
  return Object.keys({ ...a, ...b }).every((column) => a[column] === b[column]);
}

const changed = ({ from, to }: RowChange): boolean => !same(from, to);

function rowChanges(before: readonly PlanRow[], after: readonly PlanRow[]): RowChange[] {
  const was = new Map(before.map((row) => [row.id, row]));
  const is = new Map(after.map((row) => [row.id, row]));
  return [...new Set([...was.keys(), ...is.keys()])]
    .map((id) => ({ id, from: sideOf(was.get(id)), to: sideOf(is.get(id)) }))
    .filter(changed);
}

/**
 * What changed between two reads of the plan. A bout that only one of them has was drawn or discarded
 * at the same moment, on another page: that is no part of the plan, and Undo makes no bout.
 */
export function planChange(before: Plan, after: Plan): PlanChange {
  return {
    bars: rowChanges(before.bars, after.bars),
    bouts: rowChanges(before.bouts, after.bouts).filter(({ from, to }) => from && to),
  };
}

/** Two changes made one after the other, as one: a row that is back where it was is left out. */
export function joined(first: PlanChange, second: PlanChange): PlanChange {
  const join = (a: readonly RowChange[], b: readonly RowChange[]): RowChange[] => {
    const rows = new Map(a.map((row) => [row.id, row]));
    for (const row of b) rows.set(row.id, { ...row, from: (rows.get(row.id) ?? row).from });
    return [...rows.values()].filter(changed);
  };
  return { bars: join(first.bars, second.bars), bouts: join(first.bouts, second.bouts) };
}

export const isNothing = ({ bars, bouts }: PlanChange): boolean => bars.length + bouts.length === 0;
