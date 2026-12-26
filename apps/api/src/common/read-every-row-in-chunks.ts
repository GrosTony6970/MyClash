import { pagedReadOrFault } from './database-failed';
import { inListChunks, READ_PAGE } from './postgrest-in-list';
import { type PageAnswer, readEveryRowById } from './read-every-row-by-id';

/**
 * Every row of a read that names its values in an `.in()` or an `.or()` list (ruling 1138): the
 * list is cut into pieces of `IN_LIST_MAX` (a long list outgrows the request line), and each
 * piece is read page after page by id (`readEveryRowById`; PostgREST can cut a read at 1000 rows and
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

/** One piece's query, before its page: the select, the `.in()` and any other filter. */
export type PieceQuery = (piece: string[]) => {
  order(column: string): {
    gt(column: string, value: string): { limit(count: number): PromiseLike<unknown> };
    limit(count: number): PromiseLike<unknown>;
  };
};

/**
 * `readEveryRowInChunks` with its page built once: `query(piece)`, then `.order('id')`,
 * `.gt('id', after)` from page 2, and `.limit(READ_PAGE)`. The rows' select names `id`. A refused
 * page throws `PageReadFailed`, for a caller whose read is best-effort.
 */
export function readEveryRowOfList<T extends Record<string, unknown>>(
  values: readonly string[],
  query: PieceQuery,
): Promise<T[]> {
  return readEveryRowInChunks<string, T>(values, (piece, after) => {
    const page = query(piece).order('id');
    const next = after === undefined ? page : page.gt('id', after);
    return next.limit(READ_PAGE) as PromiseLike<PageAnswer<T>>;
  });
}

/** `readEveryRowOfList` whose refused page is a fault in `what`'s words (`databaseFailed`). */
export function readEveryRowOfListOrFault<T extends Record<string, unknown>>(
  what: string,
  values: readonly string[],
  query: PieceQuery,
): Promise<T[]> {
  return pagedReadOrFault(what, () => readEveryRowOfList<T>(values, query));
}
