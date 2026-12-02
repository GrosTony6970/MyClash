import { Logger } from '@nestjs/common';
import { vi } from 'vitest';

// Taken when the test file loads, before any spy: a spy laid over a spy would call itself.
const ORIGINAL = { warn: Logger.prototype.warn, error: Logger.prototype.error };

// The contexts of the two helpers' own loggers: `databaseFailed` and `storageFailed`.
const QUIET = new Set(['Database', 'Storage']);

/**
 * Drops the lines of `databaseFailed`'s own logger (`common/database-failed.ts`, context
 * `Database`) and of `storageFailed`'s (`common/storage-answer.ts`, context `Storage`) in a test
 * that drives a failed read or upload on purpose, so the suite's output stays clean. Every other
 * logger still writes. `database-failed.test.ts` and `storage-answer.test.ts` assert the lines
 * themselves.
 */
export function quietFailedCalls(): void {
  takeLines((context) => QUIET.has(context));
}

/**
 * The `warn` lines of one logger, for a test that asserts them: kept, not printed. Quiets failed
 * calls too (`quietFailedCalls`). Every other logger still writes.
 */
export function warningsOf(asked: string): () => string[] {
  const lines: string[] = [];
  takeLines((context, level, line) => {
    if (QUIET.has(context)) return true;
    if (context !== asked || level !== 'warn') return false;
    lines.push(String(line));
    return true;
  });
  return () => lines;
}

type Level = keyof typeof ORIGINAL;

/** A line that is not taken is written, as it would be. */
function takeLines(taken: (context: string, level: Level, line: unknown) => boolean): void {
  for (const level of ['warn', 'error'] as const) {
    vi.spyOn(Logger.prototype, level).mockImplementation(function (
      this: Logger,
      ...args: unknown[]
    ) {
      const { context } = this as unknown as { context?: string };
      if (context && taken(context, level, args[0])) return;
      (ORIGINAL[level] as (...a: unknown[]) => void).apply(this, args);
    });
  }
}
