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

/** Is the bout on another piste or at another time on the two sides, or as long as before? */
export const movesOrGrows = ({ from, to }: RowChange): boolean =>
  !samePlace({ from, to }) || lengthOf(from) !== lengthOf(to);
const samePlace = ({ from, to }: Pick<RowChange, 'from' | 'to'>): boolean =>
  from?.['lice_id'] === to?.['lice_id'] && from?.['scheduled_at'] === to?.['scheduled_at'];
const lengthOf = (side: PlanSide) => side?.['planned_duration_override_minutes'];

/**
 * Are Undo and Redo of this change closed on a completed Event? Generate, Reset and the delete of a bar
 * are closed there. Moving bouts or adding a bar to tidy the record stays open, and so does its Undo.
 */
export const closedOnCompleted = (kind: ScheduleChangeKind): boolean =>
  kind === 'generate' || kind === 'reset' || kind === 'delete_bar';

const isPlaced = (side: PlanSide): boolean => Boolean(side?.['lice_id'] && side['scheduled_at']);

function doneTo(bouts: readonly RowChange[]): ScheduleChangeSummary['bouts'] {
  if (bouts.length === 0) return null;
  if (bouts.every(({ from, to }) => !isPlaced(from) && isPlaced(to))) return 'placed';
  if (bouts.every(({ to }) => !isPlaced(to))) return 'taken_off';
  if (bouts.every((bout) => samePlace(bout) && lengthOf(bout.from) !== lengthOf(bout.to)))
    return 'length';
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

/** The first of each group, in order. */
function firstOfEach<T extends string | number>(
  values: readonly T[],
  group: (value: T) => unknown,
) {
  const firsts = new Map<unknown, T>();
  for (const value of [...values].sort((a, b) => (a < b ? -1 : 1)))
    if (!firsts.has(group(value))) firsts.set(group(value), value);
  return [...firsts.values()];
}

/**
 * Where to look: at the places the plan goes to, else at the ones it leaves (a bar that goes away, bouts
 * taken off again). The starts are read from the database, all in one zone, so they sort as text.
 */
function goesTo(change: StoredChange, redo: boolean): ScheduleChangeSummary['goesTo'] {
  const { here, there } = sidesOf(redo);
  const on = (side: 'from' | 'to') => ({
    dayIndexes: firstOfEach(
      change.bars.flatMap((bar) => (bar[side]?.['day_index'] ?? []) as number | []),
      (day) => day,
    ),
    starts: firstOfEach(
      change.bouts.flatMap((bout) => (bout[side]?.['scheduled_at'] ?? []) as string | []),
      (start) => start.slice(0, 'YYYY-MM-DDTHH'.length),
    ),
  });
  const to = on(there);
  return to.dayIndexes.length + to.starts.length > 0 ? to : on(here);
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
