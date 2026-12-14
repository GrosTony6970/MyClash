/**
 * The notes a restore's own bouts and team seats write, taken back out (migration 0311).
 *
 * Every name that enters a bout is noted, and the worker then takes a referee off a duty that clashes
 * with it. A restored bout is no news: its names come from a file, and a Tournament restored into a
 * live Event must not move that Event's referees. The worker reads no note before 10 seconds, and a
 * restore takes each table's notes out just after it writes the table.
 */
import { databaseFailed } from '../../common/database-failed';
import { inListChunks } from '../../common/postgrest-in-list';
import type { ArchiveRow } from './archive.table-spec';

/** The slice of the client this uses. */
export interface NotesDb {
  from(table: string): {
    delete(): {
      in(
        column: string,
        values: readonly unknown[],
      ): PromiseLike<{ error: { code?: string | null; message: string } | null }>;
    };
  };
}

/** A table whose rows write notes → the note's column that names them, and where a row holds its id. */
const NOTED_BY: Readonly<Record<string, { column: string; from: string }>> = {
  matches: { column: 'match_id', from: 'id' },
  team_slots: { column: 'team_id', from: 'team_id' },
};

/** By the restored rows' ids, never by Event: another Tournament of it may have notes of its own. */
export async function dropRestoredNameArrivals(
  db: NotesDb,
  table: string,
  rows: readonly ArchiveRow[],
): Promise<void> {
  const noted = NOTED_BY[table];
  if (!noted) return;
  for (const ids of inListChunks([...new Set(rows.map((row) => row[noted.from]))])) {
    const { error } = await db.from('bout_name_arrivals').delete().in(noted.column, ids);
    if (error) throw databaseFailed('the delete of bout_name_arrivals', error);
  }
}
