import type { ChangedBar, ScheduleChangeKind, ScheduleChangeSummary } from '@myclash/types';
import type { PlanSide, RowChange } from './plan-change';

/** A row of `schedule_changes`, as the buttons and an Undo read it. */
export interface StoredChange {
  id: string;
  kind: ScheduleChangeKind;
  bars: RowChange[];
  bouts: RowChange[];
}

/** The side the plan is on before the button is pressed, and the side it goes to. */
export const sidesOf = (redo: boolean) =>
  redo ? ({ here: 'from', there: 'to' } as const) : ({ here: 'to', there: 'from' } as const);

const isPlaced = (side: PlanSide): boolean => Boolean(side?.['lice_id'] && side['scheduled_at']);

function doneTo(bouts: readonly RowChange[]): ScheduleChangeSummary['bouts'] {
  if (bouts.length === 0) return null;
  if (bouts.every(({ from, to }) => !isPlaced(from) && isPlaced(to))) return 'placed';
  if (bouts.every(({ to }) => !isPlaced(to))) return 'taken_off';
  return 'moved';
}

function barOf({ id, from, to }: RowChange): ChangedBar {
  const bar = (to ?? from)!;
  return {
    id,
    blockType: bar['block_type'] as ChangedBar['blockType'],
    label: (bar['label'] as string | null) ?? null,
    nameKind: (bar['name_kind'] as ChangedBar['nameKind']) ?? null,
    competitionId: (bar['competition_id'] as string | null) ?? null,
    competitionPhase: (bar['competition_phase'] as ChangedBar['competitionPhase']) ?? null,
    competitionRound: (bar['competition_round'] as number | null) ?? 1,
  };
}

/** The first of the days or the starts that `side` names. */
function first(rows: readonly RowChange[], side: 'from' | 'to', column: string) {
  const values = rows.flatMap((row) => (row[side]?.[column] ?? []) as string | number | []);
  return values.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))[0];
}

/**
 * Where to look: at the place the plan goes to, else at the one it leaves (a bar that goes away, bouts
 * taken off again). The starts are read from the database, all in one zone, so they sort as text.
 */
function goesTo(change: StoredChange, redo: boolean): ScheduleChangeSummary['goesTo'] {
  const { here, there } = sidesOf(redo);
  for (const side of [there, here]) {
    const dayIndex = first(change.bars, side, 'day_index');
    if (dayIndex !== undefined) return { dayIndex: Number(dayIndex) };
    const startsAt = first(change.bouts, side, 'scheduled_at');
    if (startsAt !== undefined) return { startsAt: String(startsAt) };
  }
  return null;
}

/** By day, then by start: a bar that was moved comes before the bars it pushed. */
const byStart = ({ from, to }: RowChange): string => {
  const bar = (from ?? to)!;
  return `${String(bar['day_index']).padStart(3, '0')} ${String(bar['start_time'])}`;
};

export function summaryOf(change: StoredChange, redo: boolean): ScheduleChangeSummary {
  return {
    id: change.id,
    kind: change.kind,
    boutIds: change.bouts.map((bout) => bout.id),
    bouts: doneTo(change.bouts),
    bars: [...change.bars].sort((a, b) => (byStart(a) < byStart(b) ? -1 : 1)).map(barOf),
    goesTo: goesTo(change, redo),
  };
}
