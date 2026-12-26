/**
 * The parts of the Supabase double that callers do not name.
 *
 * Split out of supabase-chain.ts to keep both files inside the 400-line budget,
 * not because the seam is interesting: import the public shapes from
 * supabase-chain.ts, which re-exports everything a test needs.
 */
import { vi, type Mock } from 'vitest';

/** What a PostgREST call resolves to. */
export interface ChainResult {
  data?: unknown;
  error?: { message: string; code?: string } | null;
  count?: number | null;
}

/** One row of a simulated table. */
export type SupabaseRow = Record<string, unknown>;

/**
 * A seeded table the double filters, rather than a canned answer.
 *
 * The key is `rows` and it is required. Sniffing an array for row-shaped
 * objects would be a guess, and a wrong guess here silently changes what a test
 * asserts.
 */
export interface SeededTable {
  rows: readonly SupabaseRow[];
  /**
   * What the DATABASE adds to an inserted row, for `insert(…).select()`.
   *
   * A fixture is not a database: it cannot generate the id or the timestamps
   * that a real INSERT … RETURNING hands back, and code downstream keys on
   * them. Echoing the row as written would put `undefined` where an id belongs
   * and carry it into every later write — so this is declared, not guessed, and
   * a read-back with nothing declared THROWS rather than inventing one.
   *
   * Applied over the row as written. A function receives each row and its
   * position, for the call that inserts more than one.
   */
  returning?: SupabaseRow | ((row: SupabaseRow, index: number) => SupabaseRow);
  /**
   * A server with a row cap (`db-max-rows`): one read answers at most this many rows, whatever its
   * `limit` asked, and says nothing. Opt-in, and not our server's setting (`READ_PAGE`): it proves
   * that a paged read asks for the next page. A seed without it answers every row it holds, as ours does.
   */
  maxRows?: number;
  /** The table's unique indexes, by their columns: an insert of a seeded row's values is a 23505. */
  unique?: readonly (readonly string[])[];
}

/** Everything a table may be configured with. */
export type TableSeed = ChainResult | ChainResult[] | SeededTable;

/**
 * Chain methods that narrow, sort or truncate a seeded table.
 *
 * Deliberately short. Every entry is here because a module under test calls it;
 * see UNSIMULATED for why the rest throw rather than pass through.
 */
const NARROWING = [
  'eq',
  'neq',
  'in',
  'is',
  'not',
  'gte',
  'gt',
  'lte',
  'lt',
  'ilike',
  'or',
  'contains',
  'order',
  'limit',
  'range',
] as const;

/** Chain methods that describe the query without changing which rows come back. */
const PASS_THROUGH = ['select', 'returns', 'throwOnError', 'abortSignal'] as const;

/**
 * Write verbs. They chain, and they do not change what a later read of the same
 * table returns — a seeded table is a fixture, not a database.
 */
const WRITES = ['insert', 'update', 'upsert', 'delete'] as const;

/**
 * Filters this module does not model.
 *
 * On a canned seed they chain and are ignored, exactly as before. On a SEEDED
 * TABLE they throw, because the alternative is returning every row and letting
 * the test assert less than it appears to — the same failure that makes an
 * unconfigured table throw rather than resolve to null. Implement one when a
 * caller needs it; do not make it quietly pass.
 */
export const UNSIMULATED = ['like', 'overlaps', 'filter', 'match'] as const;

/** Filters and modifiers — each returns the builder, so chains nest freely. */
const CHAINABLE = [...PASS_THROUGH, ...WRITES, ...NARROWING, ...UNSIMULATED] as const;

/** Methods that resolve rather than chain. */
const TERMINAL = ['single', 'maybeSingle', 'csv'] as const;

type ChainMethod = (typeof CHAINABLE)[number] | (typeof TERMINAL)[number];

export type SupabaseChain = Record<ChainMethod, Mock> & PromiseLike<ChainResult>;

/** PostgREST's answer when `single()` did not find exactly one row. */
export const notExactlyOneRow = (): ChainResult => ({
  data: null,
  error: { message: 'JSON object requested, multiple (or no) rows returned', code: 'PGRST116' },
});

export const unsupported = (method: string, detail: string): Error =>
  new Error(
    `supabaseChain: ${method} is not simulated on a seeded table (${detail}). ` +
      `Model it here, or seed this table with { data } if the filter is not what the test is about.`,
  );

/** One filter a query was scoped by, in call order. */
export interface RecordedFilter {
  method: string;
  args: readonly unknown[];
}

/**
 * A write, with the filters that decided which rows it hit.
 *
 * The filters are the point. A record of `{ table, row }` alone says a match row
 * was cleared and cannot say WHICH — so a cascade that clears the wrong bout
 * still satisfies it.
 */
export interface RecordedWrite {
  table: string;
  op: (typeof WRITES)[number];
  row: unknown;
  filters: readonly RecordedFilter[];
}

const PASS_THROUGH_SET: ReadonlySet<string> = new Set(PASS_THROUGH);
const WRITE_SET: ReadonlySet<string> = new Set(WRITES);

/** Where one chain's filters accumulate. One chain is one query. */
export interface QueryLog {
  filters: RecordedFilter[];
  note(method: string, args: readonly unknown[]): void;
}

export const newQueryLog = (): QueryLog => {
  const filters: RecordedFilter[] = [];
  return { filters, note: (method, args) => filters.push({ method, args }) };
};

export type WriteSink = { table: string; writes: RecordedWrite[] } | null;

/**
 * A thenable that computes at AWAIT time.
 *
 * This module used to bind `Promise.resolve(result)` once at construction, which
 * fixes the answer before any filter can run. Filtering cannot exist on that
 * shape, so the promise is built per call instead.
 */
function lazyThenable(resolve: () => ChainResult): SupabaseChain {
  return {
    then: (onFulfilled?: ((value: ChainResult) => unknown) | null, onRejected?: unknown) =>
      Promise.resolve(resolve()).then(
        onFulfilled ?? undefined,
        (onRejected ?? undefined) as undefined,
      ),
    catch: (onRejected?: unknown) => Promise.resolve(resolve()).catch(onRejected as undefined),
    finally: (onFinally?: (() => void) | null) =>
      Promise.resolve(resolve()).finally(onFinally ?? undefined),
  } as unknown as SupabaseChain;
}

/**
 * Write verbs record when called but carry the LIVE filter array.
 *
 * PostgREST spells it `.update(row).eq('id', x)`, so the scope arrives after the
 * verb. One chain is one query, so every filter on it belongs to this write
 * whatever order the calls came in — a copy taken here would record an unscoped
 * write and lose the only thing that names the row.
 */
function installWrites(chain: SupabaseChain, log: QueryLog, sink: WriteSink): void {
  if (!sink) return;
  for (const op of WRITES) {
    chain[op] = vi.fn((row?: unknown) => {
      sink.writes.push({ table: sink.table, op, row, filters: log.filters });
      return chain;
    });
  }
}

/**
 * What Postgres answers an upsert that names one row twice: two of its rows agree on every
 * `onConflict` column, and DO UPDATE cannot touch a row a second time (21000, the whole statement).
 * Null for one it takes: an `ignoreDuplicates` (DO NOTHING), a null cell (nulls are not equal), and
 * an upsert that names no column (its key is the table's primary key, which the double does not know).
 */
function sameRowTwice(
  written: unknown,
  options: { onConflict?: string; ignoreDuplicates?: boolean } | undefined,
): ChainResult | null {
  if (!Array.isArray(written) || !options?.onConflict || options.ignoreDuplicates) return null;
  const columns = options.onConflict.split(',').map((column) => column.trim());
  const seen = new Set<string>();
  for (const row of written as SupabaseRow[]) {
    const key = columns.map((column) => row[column] ?? null);
    if (key.includes(null)) continue;
    const text = JSON.stringify(key);
    if (seen.has(text)) {
      return {
        data: null,
        error: {
          code: '21000',
          message: 'ON CONFLICT DO UPDATE command cannot affect row a second time',
        },
      };
    }
    seen.add(text);
  }
  return null;
}

/** The lazy core: every method chains, and nothing resolves before it is asked. */
export function buildChain(
  answer: () => ChainResult,
  rows: (() => SupabaseRow[]) | null,
  log: QueryLog,
  sink: WriteSink,
): SupabaseChain {
  let refusedUpsert: ChainResult | null = null;
  const resolve = () => refusedUpsert ?? answer();
  const chain = lazyThenable(resolve);

  for (const method of CHAINABLE) {
    chain[method] = vi.fn((...args: unknown[]) => {
      // A projection does not scope a write; a filter does. Writes record
      // themselves rather than as their own scope.
      if (!PASS_THROUGH_SET.has(method) && !WRITE_SET.has(method)) log.note(method, args);
      return chain;
    });
  }
  installWrites(chain, log, sink);
  const takeUpsert = chain.upsert;
  chain.upsert = vi.fn((row?: unknown, options?: { onConflict?: string }) => {
    refusedUpsert = sameRowTwice(row, options);
    return takeUpsert(row, options) as SupabaseChain;
  });

  if (!rows) {
    for (const method of TERMINAL) chain[method] = vi.fn(() => Promise.resolve(resolve()));
    return chain;
  }
  installRowTerminals(chain, resolve, rows);
  return chain;
}

/** The terminals of a chain over rows: `maybeSingle`, `single`, and `csv` refused. */
function installRowTerminals(
  chain: SupabaseChain,
  resolve: () => ChainResult,
  rows: () => SupabaseRow[],
): void {
  // `maybeSingle` means "nought or one", not "the first one". PostgREST nulls
  // `data` and returns PGRST116 the moment two rows match, and a great many
  // reads here ignore `error` — so a fixture that quietly handed back row zero
  // let a filter that does not narrow pass as one that does, and hid the exact
  // production failure (a user in two organizations reading as a member of
  // none). Only `single` demands exactly one; `maybeSingle` still allows zero.
  // A query the database refuses (`nullBoundRefusal`) answers its error on every terminal.
  const refused = (): ChainResult | null => {
    const answer = resolve();
    return answer.error ? { data: null, error: answer.error } : null;
  };
  chain.maybeSingle = vi.fn(() => {
    const found = rows();
    return Promise.resolve(
      refused() ??
        (found.length > 1 ? notExactlyOneRow() : { data: found[0] ?? null, error: null }),
    );
  });
  chain.single = vi.fn(() => {
    const found = rows();
    return Promise.resolve(
      refused() ?? (found.length === 1 ? { data: found[0], error: null } : notExactlyOneRow()),
    );
  });
  chain.csv = vi.fn(() => {
    throw unsupported('csv', 'it would have to render rows as text');
  });
}

/**
 * What an INSERT … RETURNING hands back, for a fixture that cannot generate one.
 *
 * Postgres stamps the row it stored: the caller's own columns plus the id and
 * the timestamps it created. Four sites in match-forfeits alone key on that id
 * immediately afterwards, so echoing the row as written would put `undefined`
 * where an id belongs and carry it into every later write — silent, and exactly
 * the class this module exists to remove. So the stamp is DECLARED by the seed,
 * and a read-back with nothing declared throws rather than inventing one.
 */
export function stampWritten(
  written: readonly SupabaseRow[],
  seed: SeededTable,
  seeded: readonly SupabaseRow[],
): SupabaseRow[] {
  const stamp = seed.returning;
  // Purely additive. With no stamp declared the read-back resolves from the
  // fixture exactly as it always did — which is the older idiom, "seed the row
  // the write reads back", and some fixtures depend on the EMPTY case: a
  // bracket seed returns no slots on purpose so the placeholder-match path
  // never runs. Throwing here broke twelve of those.
  if (!stamp) return [...seeded];
  return written.map((row, index) => ({
    ...row,
    ...(typeof stamp === 'function' ? stamp(row, index) : stamp),
  }));
}

/** The rows an `insert()` was given, as a list whether it was handed one or many. */
const writtenRows = (row: unknown): SupabaseRow[] =>
  Array.isArray(row) ? (row as SupabaseRow[]) : [row as SupabaseRow];

/**
 * What the chain has been ASKED for, which is what decides its answer.
 *
 * Held as one object so the installers below can be module-scope functions
 * rather than closures inside `seededTableChain`, which is at its line budget.
 */
export interface ReadMode {
  counting: 'exact' | null;
  headOnly: boolean;
  /**
   * Rows an `insert()` was given, and whether `select()` then asked for them.
   *
   * PostgREST returns no rows for a write unless the caller asks for a
   * representation, which supabase-js spells `.insert(x).select()`. A bare
   * insert still resolves the way it always did, so the call sites that only
   * check `error` are untouched.
   */
  written: SupabaseRow[] | null;
  representation: boolean;
  /** The error a filter the database refuses left the query with (`nullBoundRefusal`). */
  refused?: ChainResult['error'];
}

/**
 * A range filter (`gte`, `gt`, `lte`, `lt`) on a null bound: postgrest-js sends the text `null`,
 * which the database cannot read as a time or a number, and the request fails. The double answers
 * that error RESOLVED, as postgrest-js resolves an error answer, never a throw (the audited settings
 * change, its plan's revision 18 fold 5). Null when the bound is a value. The database's exact answer
 * (a 400, or `22007`) is unverified here; either one fails closed.
 */
export function nullBoundRefusal(operator: string, column: string, value: unknown) {
  if (value !== null && value !== undefined) return null;
  return {
    message: `invalid input syntax: ${operator}.${column} was sent the bound "null"`,
    code: '22007',
  };
}

/** `update(row, { count: 'exact' })`: how many rows it wrote, whatever `maxRows` cuts of an answer. */
export function installCountedUpdate(chain: SupabaseChain, mode: ReadMode): void {
  const record = chain.update;
  chain.update = vi.fn((row?: unknown, options?: { count?: string }) => {
    if (options?.count === 'exact') mode.counting = 'exact';
    return record(row) as SupabaseChain;
  });
}

/**
 * Note the rows an insert was handed.
 *
 * Wrapped, not replaced: the recorder `buildChain` installed is what puts the
 * write in the log with the filters that scoped it.
 */
export function installInsert(chain: SupabaseChain, mode: ReadMode, seed: SeededTable): void {
  const record = chain.insert;
  chain.insert = vi.fn((row?: unknown) => {
    mode.written = writtenRows(row);
    const isTaken = (seed.unique ?? []).some((columns) =>
      mode.written!.some((one) =>
        // Null is equal to nothing.
        seed.rows.some((own) => columns.every((c) => one[c] != null && one[c] === own[c])),
      ),
    );
    if (isTaken) mode.refused ??= { message: 'duplicate key value', code: '23505' };
    return record(row) as SupabaseChain;
  });
}
