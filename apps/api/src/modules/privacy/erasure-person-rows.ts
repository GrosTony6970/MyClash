import type { FightBookEraseClient } from './erasure-fightbook';
import type { RedactionCounts } from './erasure-redaction';

interface DeleteChain {
  delete: () => {
    in: (
      column: string,
      values: string[],
    ) => {
      select: (
        columns: string,
      ) => PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>;
    };
  };
}

/**
 * The rows keyed by an erased Person's roster row that go outright: the device sessions (telemetry,
 * no historical value) and the ratings frozen when she was named on a team (0304, Call 31: the
 * number names her on another public site; her team then reads her as "no rating taken"). One list,
 * as `FIGHTBOOK_ROWS` is: a new table of this kind is one line here, and every door and every test
 * double reads it.
 */
export const ERASED_PERSON_ROWS: readonly [table: string, column: string][] = [
  ['guest_sessions', 'person_id'],
  ['team_member_ratings', 'person_id'],
];

/**
 * Both erasure doors (`redactSubject`, `anonymiseGlobalPerson`) delete these rows of the roster
 * rows they reach, in the list's order, and count each table. Nothing is read for no row. A failed
 * delete throws: erasure is retried whole, and these rows are found again by the same Person ids.
 */
export async function erasePersonRows(
  db: FightBookEraseClient,
  personIds: string[],
): Promise<RedactionCounts> {
  const counts: RedactionCounts = {};
  if (personIds.length === 0) return counts;
  for (const [table, column] of ERASED_PERSON_ROWS) {
    const { data, error } = await (db.from(table) as DeleteChain)
      .delete()
      .in(column, personIds)
      .select('id');
    if (error) throw new Error(`delete ${table}: ${error.message}`);
    counts[table] = (data ?? []).length;
  }
  return counts;
}
