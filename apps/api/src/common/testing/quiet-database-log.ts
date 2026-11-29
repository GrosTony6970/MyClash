import { Logger } from '@nestjs/common';
import { vi } from 'vitest';

// Taken when the test file loads, before any spy: a spy laid over a spy would call itself.
const ORIGINAL = { warn: Logger.prototype.warn, error: Logger.prototype.error };

/**
 * Drops the lines of `databaseFailed`'s own logger (`common/database-failed.ts`, context
 * `Database`) in a test that drives a failed read on purpose, so the suite's output stays clean.
 * Every other logger still writes. `database-failed.test.ts` asserts the lines themselves.
 */
export function quietDatabaseLog(): void {
  for (const level of ['warn', 'error'] as const) {
    vi.spyOn(Logger.prototype, level).mockImplementation(function (
      this: Logger,
      ...args: unknown[]
    ) {
      if ((this as unknown as { context?: string }).context === 'Database') return;
      (ORIGINAL[level] as (...a: unknown[]) => void).apply(this, args);
    });
  }
}
