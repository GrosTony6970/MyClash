/**
 * duty-units.ts — a referee duty as people count it: one person, one role, one unit (a Pool, a Swiss
 * round on one piste, a bracket bout), however many rows hold it.
 *
 * A Pool's crew is one row, or one row per bout once somebody replaced somebody (ruling 1064), and a
 * Swiss crew is always one row per bout. A referee with nine rows has one duty: he is told once, his
 * alert rings once, and he counts once. A row left on a voided bout is no duty.
 *
 * The board groups the same way from the units it has loaded (`existingDuties`); this reads no more
 * than the bouts the rows name, for the doors that have no board.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { readEveryRowOfListOrFault } from '../../common/read-every-row-in-chunks';

/** A Pool or bout duty, as stored. */
export interface DutyOfUnit {
  id: string;
  person_id: string;
  role: string | null;
  pool_id: string | null;
  match_id: string | null;
}

export interface UnitDuty<Row> {
  /** The unit: `pool:<id>`, `swiss:<round>:<piste>` or `bout:<id>`. */
  unit: string;
  /** Every row of it, in the order they were given. */
  rows: Row[];
}

interface BoutRow extends Record<string, unknown> {
  id: string;
  pool_id: string | null;
  swiss_round_id: string | null;
  lice_id: string | null;
  status: string;
}

const unitOf = (bout: BoutRow): string =>
  bout.pool_id
    ? `pool:${bout.pool_id}`
    : bout.swiss_round_id
      ? `swiss:${bout.swiss_round_id}:${bout.lice_id ?? ''}`
      : `bout:${bout.id}`;

/** The rows as duties, in the order of their first row. A row on a voided or a gone bout is in none. */
export async function dutiesByUnit<Row extends DutyOfUnit>(
  db: Pick<SupabaseClient, 'from'>,
  rows: readonly Row[],
): Promise<Array<UnitDuty<Row>>> {
  const boutIds = new Set(
    rows.map((row) => row.match_id).filter((id): id is string => id !== null),
  );
  const bouts = await readEveryRowOfListOrFault<BoutRow>(
    'the read of matches',
    [...boutIds],
    (ids) =>
      db.from('matches').select('id, pool_id, swiss_round_id, lice_id, status').in('id', ids),
  );
  const unitOfBout = new Map(
    bouts.flatMap((bout) => (bout.status === 'voided' ? [] : [[bout.id, unitOf(bout)] as const])),
  );
  const duties = new Map<string, UnitDuty<Row>>();
  for (const row of rows) {
    const unit = row.pool_id ? `pool:${row.pool_id}` : unitOfBout.get(row.match_id ?? '');
    if (!unit) continue;
    const key = `${unit}|${row.role ?? ''}|${row.person_id}`;
    const duty = duties.get(key) ?? { unit, rows: [] };
    duty.rows.push(row);
    duties.set(key, duty);
  }
  return [...duties.values()];
}
