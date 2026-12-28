import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { readSources } from './check-api-boot.mjs';
import { toRepoPath } from './lib/repo-scan.mjs';

/**
 * The selective gates (`.claude/skills/myclash-gates/gates-select.sh`) run `pnpm test:scripts` only
 * when the diff reaches a file that those tests hold. `check-api-boot.test.mjs` counts the queues of
 * every `@Processor` in the API's source, so a new worker makes it red: the queue of the recap's
 * message did, and no gate between commits said so. This test reads the step's pattern out of the
 * script, and holds it to the processors that the API has.
 *
 * `GATES_SELECT_SCRIPT` points it at another copy of the script: the way to prove it red without
 * editing the real one.
 */

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT =
  process.env.GATES_SELECT_SCRIPT ??
  join(ROOT, '.claude', 'skills', 'myclash-gates', 'gates-select.sh');

/** The pattern the script's `has` tests before it runs `pnpm test:scripts`. */
function scriptTestsPattern(script) {
  const step =
    /^if has '([^']+)'; then\r?\n\s+SCRIPT_TESTS=1\r?\n\s+gate script-tests pnpm test:scripts\r?$/mu;
  const [, pattern] = step.exec(script) ?? [];
  assert.ok(pattern, `no step of ${SCRIPT} runs pnpm test:scripts behind an \`if has\``);
  return new RegExp(pattern);
}

const pattern = scriptTestsPattern(readFileSync(SCRIPT, 'utf8'));

test('a diff that reaches a processor of the API runs the script tests', () => {
  const processors = readSources(join(ROOT, 'apps', 'api', 'src'))
    .filter(({ text }) => /^@Processor\(/mu.test(text))
    .map(({ path }) => toRepoPath(path, ROOT));
  assert.ok(processors.length > 0, 'the API has no processor');
  const missed = processors.filter((file) => !pattern.test(file));
  assert.deepEqual(missed, [], `the script-tests step of ${SCRIPT} skips a diff to:`);
  assert.ok(pattern.test('apps/api/src/workers/a-new.worker.ts'));
});

test('a diff to a script runs them, and one to another part of the API does not', () => {
  const selected = [
    'scripts/check-api-boot.mjs',
    'infra/ops-runner/x.mjs',
    'eslint-rules/x.mjs',
    'package.json',
    'apps/api/package.json',
    'apps/api/src/modules/recap/recap.service.ts',
    'packages/ui/src/x.tsx',
    'docs/ARCHITECTURE.md',
  ].filter((file) => pattern.test(file));
  assert.deepEqual(selected, [
    'scripts/check-api-boot.mjs',
    'infra/ops-runner/x.mjs',
    'eslint-rules/x.mjs',
    'package.json',
    'apps/api/package.json',
  ]);
});
