/**
 * The hits read of the standings (`hitsByMatch`) for a test whose database answers a queue of
 * chains: it is paged by id, so it asks once more after the last row. Test-only.
 */
import { vi } from 'vitest';

/** One chain per request: the rows, then the empty page that ends the read. No rows: one request. */
export function hitPages(rows: ReadonlyArray<Record<string, unknown>>) {
  const page = (data: unknown[]) => {
    const chain: Record<string, unknown> = Object.assign(Promise.resolve({ data, error: null }));
    for (const method of ['select', 'in', 'eq', 'order', 'gt', 'limit']) {
      chain[method] = vi.fn().mockReturnValue(chain);
    }
    return chain;
  };
  if (rows.length === 0) return [page([])];
  return [page(rows.map((row, i) => ({ id: `hit-${i}`, ...row }))), page([])];
}
