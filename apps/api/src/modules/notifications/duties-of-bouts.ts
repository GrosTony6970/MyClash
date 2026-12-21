/**
 * duties-of-bouts.ts — the LOCKED referee duties whose start a write of these bouts can move.
 *
 * A duty starts at the earliest placed bout it covers (`schedule/duty-windows.ts`): its own bout,
 * or every bout of its own Pool. So a bout that gets another time or piste touches the duties on
 * that bout, and the duties on its Pool. A row holds exactly one of piste, Pool and bout
 * (`referee_assignments_scope_check`), so a row with a `pool_id` is a Pool duty. A bout that is
 * DELETED touches the duties on its Pool too, and is asked by its Pool (`lockedDutiesOfPools`).
 *
 * A crew held bout by bout is one row per bout, and one duty: its alert is one, at its earliest bout
 * (`duty-units.ts`). So every row on the Pool or the Swiss round of a moved bout is asked, not only the
 * rows on that bout: the duty may start at another one now.
 *
 * Only locked duties are asked: an unlocked one rings for nobody (operator ruling 220), and the
 * next lock sets its alerts.
 *
 * A failed read throws a plain Error, never "no duty": the caller says what that leaves as it was.
 */
import { DUTY_BOUT_COLUMNS } from '../referees/duty-units';
import type { SupabaseService } from '../supabase/supabase.service';
import { readEveryRowOfList, type PieceQuery } from '../../common/read-every-row-in-chunks';
import { ROUND_CODE_INPUTS } from '../matches/round-code.helper';

type Db = SupabaseService['service'];

/** A locked duty as both alert families read it: one row serves the referee's and his followers'. */
export interface LockedDuty {
  id: string;
  person_id: string | null;
  event_id: string | null;
  pool_id: string | null;
  match_id: string | null;
  role: string | null;
  status: string | null;
  matches?: {
    match_number_label?: string | null;
    lices?: { name?: string | null } | null;
  } | null;
}

/** The columns of `LockedDuty`: the bout's unit, piste and code with it. */
export const LOCKED_DUTY_COLUMNS = `id, person_id, event_id, pool_id, match_id, role, status, matches ( match_number_label, ${DUTY_BOUT_COLUMNS}, lices ( name ), ${ROUND_CODE_INPUTS} )`;

const distinct = (ids: ReadonlyArray<string | null>): string[] => [
  ...new Set(ids.filter((id): id is string => Boolean(id))),
];

/** Every row `query` answers for these ids, page after page; a failed page in `what`'s words. */
async function everyRow<T>(what: string, ids: readonly string[], query: PieceQuery): Promise<T[]> {
  try {
    return (await readEveryRowOfList(ids, query)) as T[];
  } catch (err) {
    throw new Error(`${what} read failed: ${err instanceof Error ? err.message : String(err)}`, {
      cause: err,
    });
  }
}

/** The locked duties written on these bouts, or on the whole of these Pools. */
const dutiesOn = (
  db: Db,
  what: string,
  column: 'match_id' | 'pool_id',
  ids: readonly string[],
): Promise<LockedDuty[]> =>
  everyRow<LockedDuty>(what, ids, (piece) =>
    db
      .from('referee_assignments')
      .select(LOCKED_DUTY_COLUMNS)
      .eq('status', 'confirmed')
      .in(column, piece),
  );

/** Every bout of these Pools or Swiss rounds. */
async function boutsIn(
  db: Db,
  column: 'pool_id' | 'swiss_round_id',
  ids: readonly string[],
): Promise<string[]> {
  const rows = await everyRow<{ id: string }>('bouts beside the moved ones', ids, (piece) =>
    db.from('matches').select('id').in(column, piece),
  );
  return rows.map((row) => row.id);
}

/** `matchIds`: at most `IN_LIST_MAX` of them, as the refresher hands its bouts. */
export async function lockedDutiesOfBouts(
  db: Db,
  matchIds: readonly string[],
): Promise<LockedDuty[]> {
  const moved = await everyRow<{ pool_id: string | null; swiss_round_id: string | null }>(
    'moved bouts',
    matchIds,
    (ids) => db.from('matches').select('id, pool_id, swiss_round_id').in('id', ids),
  );
  const poolIds = distinct(moved.map((bout) => bout.pool_id));
  const rounds = distinct(moved.map((bout) => bout.swiss_round_id));
  const bouts = distinct([
    ...matchIds,
    ...(await boutsIn(db, 'pool_id', poolIds)),
    ...(await boutsIn(db, 'swiss_round_id', rounds)),
  ]);
  return [
    ...(await dutiesOn(db, 'duties on the moved bouts', 'match_id', bouts)),
    ...(await dutiesOn(db, 'duties on the Pools', 'pool_id', poolIds)),
  ];
}

/**
 * The locked duties on these Pools: the door for bouts that were deleted, which cannot be named
 * any more. A row on one of the deleted bouts went with its bout (0179); the duty it was part of may
 * have others, on the bouts that stay. `poolIds`: at most `IN_LIST_MAX` of them.
 */
export async function lockedDutiesOfPools(
  db: Db,
  poolIds: readonly string[],
): Promise<LockedDuty[]> {
  const whole = await dutiesOn(db, 'duties on the Pools', 'pool_id', poolIds);
  const bouts = await boutsIn(db, 'pool_id', poolIds);
  return [...whole, ...(await dutiesOn(db, 'duties on the bouts that stay', 'match_id', bouts))];
}
