import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  buildsWithTsc,
  entryPointSources,
  findLeaks,
  isTestFile,
  isTestRunnerSpecifier,
  parseWorkspaceGlobs,
  reachesTestRunner,
} from './check-test-code-leak.mjs';

// ── File classification ──────────────────────────────────────────────────────

test('recognises test files by both conventions and both extensions', () => {
  for (const path of ['a.test.ts', 'a.test.tsx', 'a.spec.ts', 'a.spec.tsx', 'x/y/z.test.ts']) {
    assert.equal(isTestFile(path), true, path);
  }
});

test('does not mistake production modules for tests', () => {
  // The five conventions the real test-only helpers actually used. None is a
  // test FILE — rule 3 is what catches these, deliberately not a name match.
  for (const path of [
    'double-elim-test-helpers.ts',
    'common/testing/migration-schema.ts',
    'hema-ratings.fixtures.ts',
    'double-elim-simulation.harness.ts',
    'latest.ts',
    'contest.ts',
  ]) {
    assert.equal(isTestFile(path), false, path);
  }
});

test('recognises test-runner specifiers, not lookalikes', () => {
  for (const s of ['vitest', '@vitest/spy', 'node:test', 'jest', '@jest/globals']) {
    assert.equal(isTestRunnerSpecifier(s), true, s);
  }
  for (const s of ['vitest-fetch-mock', 'my-vitest', '@myclash/types', 'node:fs', 'testing']) {
    assert.equal(isTestRunnerSpecifier(s), false, s);
  }
});

// ── Workspace discovery ──────────────────────────────────────────────────────

test('reads the packages globs out of pnpm-workspace.yaml', () => {
  const yaml = [
    'packages:',
    "  - 'apps/*'",
    "  - 'packages/*'",
    '',
    'overrides:',
    '  glob: ^10',
  ].join('\n');
  assert.deepEqual(parseWorkspaceGlobs(yaml), ['apps/*', 'packages/*']);
});

test('throws rather than scanning nothing when the block is missing or empty', () => {
  assert.throws(() => parseWorkspaceGlobs('overrides:\n  glob: ^10\n'), /no top-level/);
  assert.throws(() => parseWorkspaceGlobs('packages:\n\nfoo: 1\n'), /empty/);
});

test('detects tsc-driven builds, including the cleaned and nest forms', () => {
  assert.equal(buildsWithTsc('tsc --project tsconfig.build.json'), true);
  assert.equal(
    buildsWithTsc(`node -e "require('fs').rmSync('dist')" && tsc --project tsconfig.build.json`),
    true,
  );
  assert.equal(buildsWithTsc('nest build'), true);
  assert.equal(buildsWithTsc('next build'), false);
  assert.equal(buildsWithTsc('echo noop'), false);
  assert.equal(buildsWithTsc(undefined), false);
});

// ── Entry points ─────────────────────────────────────────────────────────────

test('maps dist entry points in main/types/exports back to src', () => {
  const sources = entryPointSources({
    main: './dist/index.js',
    types: './dist/index.d.ts',
    exports: {
      '.': { types: './dist/index.d.ts', default: './dist/index.js' },
      './scheduling': { default: './dist/scheduling/index.js' },
    },
  });
  assert.equal(sources.has('src/index.ts'), true);
  assert.equal(sources.has('src/scheduling/index.ts'), true);
});

test('treats src/main.ts as an entry even with no manifest fields', () => {
  // Nest apps declare no `main`; the Dockerfile runs `node dist/main.js`.
  assert.equal(entryPointSources({}).has('src/main.ts'), true);
});

// ── Taint propagation ────────────────────────────────────────────────────────

test('taints a module that reaches a test runner through a chain', () => {
  const files = ['a.ts', 'b.ts', 'c.ts', 'clean.ts'];
  const imports = new Map([
    ['a.ts', new Set(['b.ts'])],
    ['b.ts', new Set(['c.ts'])],
    ['c.ts', new Set()],
    ['clean.ts', new Set()],
  ]);
  const bare = new Map([
    ['a.ts', new Set()],
    ['b.ts', new Set()],
    ['c.ts', new Set(['vitest'])],
    ['clean.ts', new Set(['node:fs'])],
  ]);
  const tainted = reachesTestRunner(files, imports, bare);
  // This is the whole point: a.ts names no test runner anywhere in its source,
  // but requiring it in a --prod container still dies two hops down.
  assert.deepEqual([...tainted].sort(), ['a.ts', 'b.ts', 'c.ts']);
});

// ── The rules ────────────────────────────────────────────────────────────────

const noImports = (files) => new Map(files.map((f) => [f, new Set()]));
const noBare = (files) => new Map(files.map((f) => [f, new Set()]));
const identity = (f) => f;

test('rule 1: flags a test file left in the emit surface', () => {
  const files = ['svc.ts', 'svc.test.ts'];
  const found = findLeaks({
    emitFiles: files,
    allFiles: files,
    imports: noImports(files),
    bare: noBare(files),
    label: identity,
  });
  assert.equal(found.length, 1);
  assert.match(found[0], /svc\.test\.ts: test file is in the emit surface/);
});

test('rule 2: flags an emitted module that imports vitest directly', () => {
  const files = ['helper.ts'];
  const found = findLeaks({
    emitFiles: files,
    allFiles: files,
    imports: noImports(files),
    bare: new Map([['helper.ts', new Set(['vitest'])]]),
    label: identity,
  });
  assert.equal(found.length, 1);
  assert.match(found[0], /reaches a test runner/);
});

test('rule 3: flags a module only tests import', () => {
  const files = ['harness.ts', 'a.test.ts'];
  const found = findLeaks({
    emitFiles: ['harness.ts'],
    allFiles: files,
    imports: new Map([
      ['harness.ts', new Set()],
      ['a.test.ts', new Set(['harness.ts'])],
    ]),
    bare: noBare(files),
    label: identity,
  });
  assert.equal(found.length, 1);
  assert.match(found[0], /^harness\.ts: only tests use it/);
});

test('rule 3: a module with any production importer is fine', () => {
  const files = ['shared.ts', 'svc.ts', 'a.test.ts'];
  const found = findLeaks({
    emitFiles: ['shared.ts', 'svc.ts'],
    allFiles: files,
    imports: new Map([
      ['shared.ts', new Set()],
      ['svc.ts', new Set(['shared.ts'])],
      ['a.test.ts', new Set(['shared.ts'])],
    ]),
    bare: noBare(files),
    label: identity,
  });
  assert.deepEqual(found, []);
});

test('rule 3: a module with NO importers is fine', () => {
  // Controllers wired by decorators, barrels, entry points — zero relative
  // importers is normal and must not read as a leak.
  const files = ['orphan.ts'];
  assert.deepEqual(
    findLeaks({
      emitFiles: files,
      allFiles: files,
      imports: noImports(files),
      bare: noBare(files),
      label: identity,
    }),
    [],
  );
});

test('rule 3: package entry points are exempt', () => {
  // packages/time/src/index.ts is imported by consumers through the package
  // NAME, which a relative-import graph cannot see. Without the entry-point
  // exemption it looks test-only.
  const files = ['src/index.ts', 'src/index.test.ts'];
  const found = findLeaks({
    emitFiles: ['src/index.ts'],
    allFiles: files,
    imports: new Map([
      ['src/index.ts', new Set()],
      ['src/index.test.ts', new Set(['src/index.ts'])],
    ]),
    bare: noBare(files),
    entries: new Set(['src/index.ts']),
    label: identity,
  });
  assert.deepEqual(found, []);
});

test('rule 3: an allowlisted production module is not flagged', () => {
  const files = ['contract.ts', 'a.test.ts'];
  const args = {
    emitFiles: ['contract.ts'],
    allFiles: files,
    imports: new Map([
      ['contract.ts', new Set()],
      ['a.test.ts', new Set(['contract.ts'])],
    ]),
    bare: noBare(files),
    label: identity,
  };
  assert.equal(findLeaks(args).length, 1);
  assert.deepEqual(findLeaks({ ...args, allowed: { 'contract.ts': 'why' } }), []);
});

/** The modules rule 3 names, for a graph written as `{ file: [what it imports] }`. */
function testOnly(graph, { emit, ...rest } = {}) {
  const files = Object.keys(graph);
  return findLeaks({
    emitFiles: emit ?? files.filter((file) => !/\.test\.ts$/.test(file)),
    allFiles: files,
    imports: new Map(files.map((file) => [file, new Set(graph[file])])),
    bare: noBare(files),
    label: identity,
    ...rest,
  }).map((line) => line.split(':')[0]);
}

test('rule 3: a helper used only by a fixture that only tests use is flagged', () => {
  const graph = { 'helper.ts': [], 'a.fixtures.ts': ['helper.ts'], 'a.test.ts': ['a.fixtures.ts'] };
  // The fixture is excluded, as it would be: the helper is the one still emitted.
  assert.deepEqual(testOnly(graph, { emit: ['helper.ts'] }), ['helper.ts']);
  // One production importer and the same helper is production code.
  assert.deepEqual(
    testOnly({ ...graph, 'svc.ts': ['helper.ts'] }, { emit: ['helper.ts', 'svc.ts'] }),
    [],
  );
});

test('rule 3: two helpers that import each other do not vouch for each other', () => {
  const graph = { 'a.ts': ['b.ts'], 'b.ts': ['a.ts'], 'a.test.ts': ['a.ts'] };
  assert.deepEqual(testOnly(graph), ['a.ts', 'b.ts']);
  assert.deepEqual(testOnly({ ...graph, 'svc.ts': ['b.ts'] }), []);
  // The same pair with no test near it is a module nothing uses yet, not test code.
  assert.deepEqual(testOnly({ 'a.ts': ['b.ts'], 'b.ts': ['a.ts'] }), []);
});

test('rule 3: what an entry point or an allowed module imports is production code', () => {
  const graph = { 'door.ts': ['part.ts'], 'part.ts': [], 'door.test.ts': ['door.ts', 'part.ts'] };
  assert.deepEqual(testOnly(graph), ['door.ts', 'part.ts']);
  assert.deepEqual(testOnly(graph, { entries: new Set(['door.ts']) }), []);
  assert.deepEqual(testOnly(graph, { allowed: { 'door.ts': 'why' } }), []);
});

test('a clean workspace reports nothing', () => {
  // The realistic shape: a service imported by its Nest module AND its test.
  // A service imported ONLY by its own test is genuinely uncalled, and rule 3
  // is supposed to say so — see the production-importer case above.
  const files = ['svc.ts', 'svc.module.ts', 'svc.test.ts'];
  assert.deepEqual(
    findLeaks({
      emitFiles: ['svc.ts', 'svc.module.ts'],
      allFiles: files,
      imports: new Map([
        ['svc.ts', new Set()],
        ['svc.module.ts', new Set(['svc.ts'])],
        ['svc.test.ts', new Set(['svc.ts'])],
      ]),
      bare: noBare(files),
      label: identity,
    }),
    [],
  );
});

// ── The whole gate, on a real folder ─────────────────────────────────────────

test('an excluded file that an emitted one pulls back in is caught with its test runner', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'test-code-leak-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const files = {
    'pnpm-workspace.yaml': "packages:\n  - 'apps/*'\n",
    'apps/api/package.json': JSON.stringify({ scripts: { build: 'tsc -p tsconfig.build.json' } }),
    'apps/api/tsconfig.build.json': JSON.stringify({
      include: ['src/**/*.ts'],
      exclude: ['src/**/*.test.ts', 'src/testing/**/*.ts'],
    }),
    // No test imports the fixture, so only the crash rule can name it.
    'apps/api/src/foo.fixtures.ts': "import { x } from './testing/x';\nexport const foo = x;\n",
    'apps/api/src/testing/x.ts': "import { vi } from 'vitest';\nexport const x = vi.fn();\n",
  };
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }

  const gate = fileURLToPath(new URL('./check-test-code-leak.mjs', import.meta.url));
  const run = spawnSync(process.execPath, [gate], { cwd: root, encoding: 'utf8' });
  const output = run.stdout + run.stderr;
  assert.equal(run.status, 1, output);
  for (const file of ['foo.fixtures.ts', 'testing/x.ts']) {
    assert.ok(
      output.includes(`apps/api/src/${file}: emitted module reaches a test runner`),
      output,
    );
  }
});
