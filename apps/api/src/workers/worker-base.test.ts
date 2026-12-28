import { globSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

/**
 * BullMQ keeps a job's error to itself: a worker that is not on `SentryReportingWorkerHost` fails unseen.
 * The health monitor was the one left out, the worker that watches all the others.
 */
it('reports the failures of every worker', () => {
  const src = join(__dirname, '..');
  const files = globSync('**/*.ts', { cwd: src }).filter((file) => !file.endsWith('.test.ts'));
  const bare = files.filter((file) =>
    /(?<!abstract )class \w+ extends WorkerHost\b/.test(readFileSync(join(src, file), 'utf8')),
  );
  expect(files.length).toBeGreaterThan(100);
  expect(bare).toEqual([]);
});
