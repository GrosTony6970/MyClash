/**
 * archive-read.ts — every row of an archived table whose `column` holds one of `values`.
 *
 * PostgREST can cut an archive short in two ways, and neither says so. A server with a row cap (ours
 * has none, `READ_PAGE`) stops one read at it: a Tournament of 1,100 hits would be archived with
 * 1,000, and its restore and its Exchanges CSV would lose the rest. And an `.in()` list travels in the URL, so a long
 * one fails the read. So the values go in pieces of `IN_LIST_MAX`, and each piece is read page by
 * page until a page comes back empty (`READ_PAGE`).
 *
 * The race, named: an organiser downloads the archive while the Event runs, so hits are written and
 * undone between two pages. A table keyed by `id` is read BY KEY: each page starts after the last
 * id read, so a row added or removed meanwhile cannot shift a page onto a row twice (a row twice
 * fails the whole restore on its duplicate id) or past one. The eight tables keyed by several
 * columns (`readOrder`: an Event's skills, instructors, availability, settings) are read by
 * offset: a write to one of them during the download can shift its page. They hold a few rows per
 * Event, far from one page, and are written by an organiser at a desk, not by a pad.
 */
import { databaseFailed } from '../../common/database-failed';
import { inListChunks, READ_PAGE } from '../../common/postgrest-in-list';
import { PageReadFailed, readEveryRowById } from '../../common/read-every-row-by-id';
import type { ArchiveRow } from './archive.table-spec';
import { readOrderFor, type ArchiveTableName } from './archive.tables';

type ReadResult = { data: ArchiveRow[] | null; error: { message: string; code?: string } | null };

/** The slice of the PostgREST builder a paged read uses. */
export type ReadChain = PromiseLike<ReadResult> & {
  select: (columns: string) => ReadChain;
  eq: (column: string, value: unknown) => ReadChain;
  in: (column: string, values: unknown[]) => ReadChain;
  gt: (column: string, value: unknown) => ReadChain;
  order: (column: string) => ReadChain;
  limit: (count: number) => ReadChain;
  range: (from: number, to: number) => ReadChain;
};

export async function readArchivedRows(
  from: (table: string) => ReadChain,
  table: ArchiveTableName,
  column: string,
  values: readonly unknown[],
): Promise<ArchiveRow[]> {
  const rows: ArchiveRow[] = [];
  // Once each: two pieces naming one value would read its rows twice.
  for (const piece of inListChunks([...new Set(values)])) {
    rows.push(...(await readPiece(from, table, column, piece)));
  }
  return rows;
}

async function readPiece(
  from: (table: string) => ReadChain,
  table: ArchiveTableName,
  column: string,
  piece: readonly unknown[],
): Promise<ArchiveRow[]> {
  const order = readOrderFor(table);
  const filtered = () => {
    const selected = from(table).select('*');
    return piece.length === 1 ? selected.eq(column, piece[0]) : selected.in(column, [...piece]);
  };
  if (order.length === 1 && order[0] === 'id') {
    try {
      const { rows } = await readEveryRowById<ArchiveRow>((after) => {
        const query = filtered().order('id');
        return (after === undefined ? query : query.gt('id', after)).limit(READ_PAGE);
      });
      return rows;
    } catch (err) {
      // A failed page answers in our words: a refusal is a 400, a fault a 500 (databaseFailed).
      if (err instanceof PageReadFailed) throw databaseFailed(`a paged read of ${table}`, err);
      throw err;
    }
  }
  const rows: ArchiveRow[] = [];
  for (;;) {
    let query = filtered();
    for (const key of order) query = query.order(key);
    const page = await answered(query.range(rows.length, rows.length + READ_PAGE - 1), table);
    if (page.length === 0) return rows;
    rows.push(...page);
  }
}

async function answered(query: ReadChain, table: ArchiveTableName): Promise<ArchiveRow[]> {
  const { data, error } = await query;
  if (error) throw databaseFailed(`a paged read of ${table}`, error);
  return data ?? [];
}
