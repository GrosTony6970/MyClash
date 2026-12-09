import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { scannedFiles } from './check-shared-type-leaks.mjs';
import { toRepoPath } from './lib/repo-scan.mjs';

/**
 * The selective gates (`.claude/skills/myclash-gates/gates-select.sh`) run
 * `quality:shared-types` only when the diff reaches a file that check reads. The check finds an
 * explicit `any` even in a comment, so a diff that reaches one of its files and skips it goes red
 * only in the full chain before a push (ruling 1321: twice, in Team Tournaments 6b and 7a). This
 * test reads the step's pattern out of the script, and holds it to the check's own file list.
 *
 * `GATES_SELECT_SCRIPT` points it at another copy of the script: the way to prove it red without
 * editing the real one.
 */

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT =
  process.env.GATES_SELECT_SCRIPT ??
  join(ROOT, '.claude', 'skills', 'myclash-gates', 'gates-select.sh');

/** The pattern the script's `has` tests before it runs `pnpm quality:shared-types`. */
function sharedTypesPattern(script) {
  const vars = new Map();
  const expand = (text) => text.replace(/\$\{?(\w+)\}?/g, (_, name) => vars.get(name) ?? '');
  for (const line of script.split(/\r?\n/)) {
    const assign = /^(\w+)=(?:'([^']*)'|"([^"]*)")$/.exec(line);
    if (assign) vars.set(assign[1], assign[2] ?? expand(assign[3]));
    const step = /^if has (?:'([^']*)'|"([^"]*)"); then gate \S+ pnpm quality:shared-types;/.exec(
      line,
    );
    if (step) return new RegExp(step[1] ?? expand(step[2]));
  }
  return undefined;
}

const pattern = sharedTypesPattern(readFileSync(SCRIPT, 'utf8'));

test('a diff that reaches a file the check scans runs it', () => {
  assert.ok(pattern, `no step of ${SCRIPT} runs pnpm quality:shared-types behind an \`if has\``);
  const files = scannedFiles(ROOT).map((path) => toRepoPath(path, ROOT));
  assert.ok(files.length > 0, 'the check scans no file');
  const missed = [...files, 'scripts/check-shared-type-leaks.mjs'].filter(
    (file) => !pattern.test(file),
  );
  assert.deepEqual(missed, [], `the shared-types step of ${SCRIPT} skips a diff to:`);
});

test('a diff that reaches nothing the check scans skips it', () => {
  assert.ok(pattern, `no step of ${SCRIPT} runs pnpm quality:shared-types behind an \`if has\``);
  const selected = [
    'docs/ARCHITECTURE.md',
    'README.md',
    'apps/web-staff/src/lib/x.ts',
    'packages/ui/src/x.tsx',
    'tests/e2e/06-offline-sync.spec.ts',
  ].filter((file) => pattern.test(file));
  assert.deepEqual(selected, []);
});
