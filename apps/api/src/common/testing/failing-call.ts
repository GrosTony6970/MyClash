import type { Mock } from 'vitest';
import { supabaseChain, type ChainResult, type SupabaseChain } from './supabase-chain';

/** The one call that fails: `nth` of `table`'s calls of `verb` with `columns` (a read's projection). */
export interface FailingCall {
  table: string;
  verb: 'select' | 'insert' | 'update' | 'upsert' | 'delete';
  /** A read's select string. Left out: every call of the verb counts. */
  columns?: string;
  /** 1 (the default) is the first. */
  nth?: number;
  /** What the call answers. Left out: `LOST`. */
  answer?: ChainResult;
}

/** A lost connection: a fault, whatever the call. */
export const LOST = {
  data: null,
  error: { message: 'connection to db.internal lost', code: '08006' },
};

/**
 * The database's connection cut at the commit, as PostgREST answers it: an empty code, and no word that the
 * write landed (seen with a proxy between the two, ruling 1088).
 */
export const LOST_AT_COMMIT = {
  data: null,
  error: { message: 'server closed the connection unexpectedly', code: '' },
};

/** What `databaseFailed` says of `LOST` for `what`. */
export const lostOf = (what: string): string => `${what}: connection_failure (08006)`;

/**
 * Makes one call of a `from()` double fail, and leaves every other to the double, so a test names the
 * read it is about and not the order of the ones before it. Answers whether that call was made: a case
 * whose call never runs proves nothing.
 */
export function failCall(
  from: Mock<(table: string) => SupabaseChain>,
  { table, verb, columns, nth = 1, answer = LOST }: FailingCall,
): () => boolean {
  const ask = from.getMockImplementation()!;
  let calls = 0;
  from.mockImplementation((asked) => {
    const chain = ask(asked);
    if (asked !== table) return chain;
    const call = chain[verb].getMockImplementation() as (...args: unknown[]) => unknown;
    chain[verb].mockImplementation((...args: unknown[]) => {
      const counts = columns === undefined || args[0] === columns;
      return counts && ++calls === nth ? supabaseChain(answer) : call(...args);
    });
    return chain;
  });
  return () => calls >= nth;
}
