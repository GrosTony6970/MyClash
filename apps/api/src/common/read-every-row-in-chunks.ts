import { inListChunks } from './postgrest-in-list';
import { type PageAnswer, readEveryRowById } from './read-every-row-by-id';

/**
 * Every row of a read that names its values in an `.in()` or an `.or()` list (ruling 1138): the
 * list is cut into pieces of `IN_LIST_MAX` (a long list outgrows the request line), and each
 * piece is read page after page by id (`readEveryRowById`; PostgREST cuts a read at 1000 rows and
 * says nothing). The pieces' rows come back in one list, piece after piece.
 *
 * A row that matches values of two pieces (a bout whose red side is in one and whose blue side is
 * in another) is read once per piece. A caller that counts such rows keys them by id.
 *
 * `build` gives one page's query for one piece: `.order('id')`, `.gt('id', after)` only once a row
 * was read (`after` is undefined on page 1), and `.limit(READ_PAGE)`. A refused page throws
 * `PageReadFailed`; the caller decides what its reader sees.
 */
export async function readEveryRowInChunks<V, T extends Record<string, unknown>>(
  values: readonly V[],
  build: (piece: V[], after: string | undefined) => PromiseLike<PageAnswer<T>>,
): Promise<T[]> {
  const rows: T[] = [];
  for (const piece of inListChunks(values)) {
    const read = await readEveryRowById<T>((after) => build(piece, after));
    rows.push(...read.rows);
  }
  return rows;
}
