/**
 * duty-units.ts — a referee duty as people count it: one person, one role, one unit (a Pool, a Swiss
 * round on one piste, a bracket bout), however many rows hold it.
 *
 * A Pool's crew is one row, or one row per bout once somebody replaced somebody (ruling 1064), and a
 * Swiss crew is always one row per bout. A referee with nine rows has one duty: he is told once, his
 * alert rings once, and he counts once. A row left on a voided bout is no duty.
 *
 * The board groups the same way from the units it has loaded (`existingDuties`); this reads no more
 * than the bouts the rows name, for the doors that have no board, or nothing when the rows carry their
 * bout (`DUTY_BOUT_COLUMNS`).
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  readEveryRowOfList,
  readEveryRowOfListOrFault,
} from '../../common/read-every-row-in-chunks';

type Db = Pick<SupabaseClient, 'from'>;

/** What a bout says of its unit. */
interface BoutUnit {
  pool_id?: string | null;
  swiss_round_id?: string | null;
  lice_id?: string | null;
  status?: string;
}

/** The columns of `BoutUnit`, for the `matches ( … )` embed of a duty's read. */
export const DUTY_BOUT_COLUMNS = 'pool_id, swiss_round_id, lice_id, status';

/** A Pool or bout duty, as stored. */
export interface DutyOfUnit {
  id: string;
  person_id: string | null;
  role: string | null;
  pool_id: string | null;
  match_id: string | null;
}

/** The same with its bout, a to-one embed as PostgREST hands it: an object or a one-element array. */
type DutyWithBout = DutyOfUnit & { matches?: unknown };

const boutOf = ({ matches }: DutyWithBout): BoutUnit | null =>
  ((Array.isArray(matches) ? matches[0] : matches) as BoutUnit | null | undefined) ?? null;

/** The unit a duty sits on. A piste's duty has neither Pool nor bout: it is a unit of its own. */
function unitKey(duty: DutyOfUnit, bout: BoutUnit | null): string {
  const pool = duty.pool_id ?? bout?.pool_id;
  if (pool) return `pool:${pool}`;
  if (bout?.swiss_round_id) return `swiss:${bout.swiss_round_id}:${bout.lice_id ?? ''}`;
  return duty.match_id ? `bout:${duty.match_id}` : `row:${duty.id}`;
}

/** The board's own name for the unit a duty sits on (`AssignmentBoardPool.id`). */
export function boardUnitOf(duty: DutyWithBout): string | null {
  const bout = boutOf(duty);
  const pool = duty.pool_id ?? bout?.pool_id;
  if (pool) return pool;
  if (bout?.swiss_round_id) return `swiss-${bout.swiss_round_id}-${bout.lice_id ?? 'unscheduled'}`;
  return duty.match_id ? `match-${duty.match_id}` : null;
}

const dutyKey = (duty: DutyOfUnit, bout: BoutUnit | null): string =>
  `${unitKey(duty, bout)}|${duty.role ?? ''}|${duty.person_id ?? ''}`;

/**
 * The duty as its "starting soon" is held in the queue, whatever rows hold it: the unit, the role and the
 * person. A Swiss round is one unit here, all its pistes together: a bout that moves to another piste
 * must find the alert that was set for it.
 */
export function dutyAlertKey(duty: DutyWithBout): string {
  const bout = boutOf(duty);
  const unit = duty.pool_id ?? bout?.pool_id ?? bout?.swiss_round_id ?? duty.match_id ?? duty.id;
  return `${unit}_${duty.role ?? ''}_${duty.person_id ?? ''}`;
}

function grouped<Row>(rows: readonly Row[], keyOf: (row: Row) => string): Row[][] {
  const groups = new Map<string, Row[]>();
  for (const row of rows) {
    const key = keyOf(row);
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  return [...groups.values()];
}

/** One duty, with every row of it that was read. */
export interface DutyGroup<Row> {
  /**
   * The row that names it: its message carries this id and its bout. The lowest
   * id among those on a bout that is not voided, so that every door picks the same one whatever it read
   * first, and nobody is sent to a bout that does not exist any more.
   */
  lead: Row;
  rows: Row[];
  /** The rows on a bout that is not voided: the duty is these. Empty: there is no duty left. */
  live: Row[];
}

function toDuty<Row extends DutyWithBout>(rows: Row[]): DutyGroup<Row> {
  const live = rows.filter((row) => boutOf(row)?.status !== 'voided');
  const lead = (live.length > 0 ? live : rows).reduce((a, b) => (b.id < a.id ? b : a));
  return { lead, rows, live };
}

/** The rows as duties, in the order of their first row. Each row carries its bout, if it has one. */
export const groupDuties = <Row extends DutyWithBout>(rows: readonly Row[]): DutyGroup<Row>[] =>
  grouped(rows, (row) => dutyKey(row, boutOf(row))).map(toDuty);

/** A duty's message: which duty it is, whatever rows hold it, and the rows it tells about. */
export interface DutyMessage {
  duty: string;
  rowIds: string[];
}

/** What the message of one of `groupDuties` is about: its live rows. */
export const dutyMessage = <Row extends DutyWithBout>({
  lead,
  live,
}: Pick<DutyGroup<Row>, 'lead' | 'live'>): DutyMessage => ({
  duty: dutyKey(lead, boutOf(lead)),
  rowIds: live.map((row) => row.id),
});

/** The same, one per alert (`dutyAlertKey`). */
export const groupAlertDuties = <Row extends DutyWithBout>(
  rows: readonly Row[],
): DutyGroup<Row>[] => grouped(rows, dutyAlertKey).map(toDuty);

/**
 * The other locked rows of this one's duty, this one with them: every row its alert is about
 * (`dutyAlertKey`). `select` is the read that gave the row. A Pool's own row and a bracket bout's are
 * alone. A failed read throws.
 */
export async function lockedRowsOfDuty<Row extends DutyWithBout>(
  db: Db,
  row: Row,
  select: string,
): Promise<Row[]> {
  const bout = boutOf(row);
  const unit = bout?.pool_id
    ? (['pool_id', bout.pool_id] as const)
    : bout?.swiss_round_id
      ? (['swiss_round_id', bout.swiss_round_id] as const)
      : null;
  if (!row.match_id || !row.person_id || !unit) return [row];
  const { person_id: personId } = row;
  const [column, unitId] = unit;
  const bouts = await readEveryRowOfListOrFault<{ id: string }>(
    'the read of matches',
    [unitId],
    (ids) => db.from('matches').select('id').in(column, ids),
  );
  const rows = await readEveryRowOfList<Row & Record<string, unknown>>(
    bouts.map((match) => match.id),
    (ids) =>
      db
        .from('referee_assignments')
        .select(select)
        .eq('person_id', personId)
        .eq('status', 'confirmed')
        .in('match_id', ids),
  );
  const mine = dutyAlertKey(row);
  return [row, ...rows.filter((r) => r.id !== row.id && dutyAlertKey(r) === mine)];
}

/** The rows as duties, their bouts read here. A row on a voided or a gone bout is in none. */
export async function dutiesByUnit<Row extends DutyOfUnit>(
  db: Db,
  rows: readonly Row[],
): Promise<Row[][]> {
  const boutIds = new Set(
    rows.map((row) => row.match_id).filter((id): id is string => id !== null),
  );
  const bouts = await readEveryRowOfListOrFault<
    { id: string } & BoutUnit & Record<string, unknown>
  >('the read of matches', [...boutIds], (ids) =>
    db.from('matches').select('id, pool_id, swiss_round_id, lice_id, status').in('id', ids),
  );
  const live = new Map(
    bouts.flatMap((bout) => (bout.status === 'voided' ? [] : [[bout.id, bout]])),
  );
  return grouped(
    rows.filter((row) => row.match_id === null || live.has(row.match_id)),
    (row) => dutyKey(row, live.get(row.match_id ?? '') ?? null),
  );
}
