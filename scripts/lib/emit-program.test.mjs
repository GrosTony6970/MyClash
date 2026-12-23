import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';

import { emitProgramFiles } from './emit-program.mjs';
import { toRepoPath } from './repo-scan.mjs';

/** The emit program of a real folder holding `files`, as sorted repo paths. */
function programOf(t, files, exclude) {
  const root = mkdtempSync(join(tmpdir(), 'emit-program-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const config = { compilerOptions: { types: [] }, include: ['src/**/*.ts'], exclude };
  const all = { ...files, 'tsconfig.build.json': JSON.stringify(config) };
  for (const [path, text] of Object.entries(all)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return emitProgramFiles(join(root, 'tsconfig.build.json'), root)
    .map((file) => toRepoPath(file, root))
    .sort();
}

test('an excluded file that a root file imports is in the program, and so is what it imports', (t) => {
  const program = programOf(
    t,
    {
      'src/main.ts': "import { a } from './testing/a';\nexport const main = a;\n",
      'src/testing/a.ts': "import type { B } from './b.js';\nexport const a: B = 1;\n",
      'src/testing/b.ts': 'export type B = number;\n',
      'src/testing/unused.ts': 'export const unused = 1;\n',
    },
    ['src/testing/**/*.ts'],
  );
  // b.ts is two steps from the root file and reached by a type only: tsc emits it all the same.
  // unused.ts stays out, or the list would be a glob again.
  assert.deepEqual(program, ['src/main.ts', 'src/testing/a.ts', 'src/testing/b.ts']);
});

test('two files that import each other are listed once each', (t) => {
  const program = programOf(t, {
    'src/a.ts': "import './b';\n",
    'src/b.ts': "import './a';\n",
  });
  assert.deepEqual(program, ['src/a.ts', 'src/b.ts']);
});

test('a .d.ts is not emitted, but what it imports is', (t) => {
  const program = programOf(
    t,
    {
      'src/shapes.d.ts': "import type { A } from './testing/a';\nexport type Shape = A;\n",
      'src/testing/a.ts': 'export type A = number;\n',
    },
    ['src/testing/**/*.ts'],
  );
  assert.deepEqual(program, ['src/testing/a.ts']);
});
