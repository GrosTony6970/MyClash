/**
 * The most values one PostgREST `.in()` filter carries.
 *
 * PostgREST reads `.in()` values from the URL, so a request that names every id
 * of a large batch can outgrow the request line. 200 uuids is about 8 KB once
 * encoded, the size the chunked reads in this API already use.
 */
export const IN_LIST_MAX = 200;

/**
 * The most rows one paged read asks for.
 *
 * PostgREST can be given a row cap (`db-max-rows`): it then cuts every longer read, and says nothing.
 * OURS HAS NONE: measured on 2026-12-25 on the images and settings of `infra/`, a read of 1,500 rows
 * answers 1,500. (`PGRST_DB_MAX_ROWS` in the compose files sits under Studio, for its own pages.) So a
 * read that is not paged loses nothing today, and is no bug for that.
 *
 * The paged reads stay paged: a page bounds what one answer holds in memory, and a cap set one day
 * would cost them more reads, not rows. For that they go on until a page comes back EMPTY, never until
 * one comes back short.
 */
export const READ_PAGE = 1000;

/**
 * `values` cut into pieces of at most `IN_LIST_MAX`, in order. No values, no
 * pieces — so a caller that reads once per piece reads nothing.
 */
export function inListChunks<T>(values: readonly T[]): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < values.length; i += IN_LIST_MAX) {
    chunks.push(values.slice(i, i + IN_LIST_MAX));
  }
  return chunks;
}
