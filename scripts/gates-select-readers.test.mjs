import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

/**
 * The selective gates (`.claude/skills/myclash-gates/gates-select.sh`) follow the workspace
 * graph. A test that reads ANOTHER workspace's files has no graph edge to that file, so the
 * script keeps an explicit list of such readers (its `need` and `needApi` lines). This test
 * keeps that list from going stale: it finds every test of `apps/*` and `packages/*`
 * (`*.test.ts`, `*.test.tsx`, `*.test.mjs`) that reads a file of another workspace, and fails
 * naming each one that neither the graph nor the list covers. The list is read out of the
 * script itself, so the script stays its one owner.
 *
 * The rule:
 * - A test is a reader when it calls `readFileSync`, `readFile` (`fs.promises` too),
 *   `existsSync` or `readdirSync` anywhere.
 * - Each literal path in a reader counts: a string or template that starts with `../`, `./`,
 *   `apps/<dir>`, `packages/<dir>` or `${…}/`, and a run of literal arguments that climbs
 *   (`'..', 'api', 'src'`, `...Array(7).fill('..'), 'web-admin'`) or names a workspace from
 *   the root (`'packages', 'types'`). A path after `__dirname` or `${__dirname}` resolves from
 *   the test's folder. Another string that climbs resolves from the test's folder when a file
 *   sits there, and else lands on the workspace it climbs into; another run lands on the
 *   workspace it names. A path that stays in the test's own workspace is not counted.
 * - A path that names no tracked file is cut back to the longest one that does: the check then
 *   asks for the whole folder.
 * - Covered: the test's workspace depends on the one it reads (an API-only change runs only the
 *   API, so a read of the API never counts as covered by the graph), or a `need` line for the
 *   test's workspace, or a `needApi` line for that very API test file, matches every tracked
 *   file under the path.
 *
 * Known limits (it can miss a reader; the list then stays hand-kept for that case):
 * - A path built from a variable (`join(ROOT, app)` with `app` from a list) is seen only
 *   through the literal parts the file spells out somewhere.
 * - A climb with no `__dirname` (a helper's own base) is read by the workspace name it climbs
 *   into, never by its count of `..`.
 * - A test that reads only through a helper imported from another file (no read call of its
 *   own) is not seen.
 * - A read inside one's own workspace is not checked, though an API-only change runs only the
 *   API tests that IMPORT a changed file (`vitest run --changed`).
 * - Tests outside `apps/*` and `packages/*` (`scripts/`, `tests/`, `infra/`), and reads of files
 *   outside every workspace (`tests/`, `scripts/`, `infra/`, `.github/`), are not checked.
 *
 * `GATES_SELECT_SCRIPT` points it at another copy of the script: the way to prove it red
 * without editing the real one.
 */

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT =
  process.env.GATES_SELECT_SCRIPT ??
  join(ROOT, '.claude', 'skills', 'myclash-gates', 'gates-select.sh');

const READ_CALL = /\b(readFileSync|readFile|existsSync|readdirSync)\s*\(/;
const TEST_FILE = /^(apps|packages)\/[^/]+\/.*\.test\.(ts|tsx|mjs)$/;
const QUOTED = `(?:'[^'\\n]*'|"[^"\\n]*"|\`[^\`\\n]*\`)`;
const LITERAL = new RegExp(QUOTED, 'g');
const RUN_ITEM = `(?:${QUOTED}|\\.\\.\\.Array\\(\\d+\\)\\.fill\\(['"]\\.\\.['"]\\))`;
const RUN = new RegExp(
  `(?:\\b(__dirname|import\\.meta\\.dirname)\\s*,\\s*)?${RUN_ITEM}(?:\\s*,\\s*${RUN_ITEM})+`,
  'g',
);

const workspaceOf = (path) => /^(apps|packages)\/[^/]+/.exec(path)?.[0];

/** The repo's files as git sees them (untracked ones included, ignored ones left out). */
function repoFiles() {
  return execFileSync(
    'git',
    ['ls-files', '--cached', '--others', '--exclude-standard', 'apps', 'packages'],
    {
      cwd: ROOT,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    },
  )
    .split('\n')
    .filter(Boolean);
}

/** `files` as a lookup: the workspaces by folder name, and the files under a path. */
export function repoIndex(files) {
  const workspaces = new Map();
  for (const file of files) {
    const match = /^((apps|packages)\/([^/]+))\/package\.json$/.exec(file);
    if (match) workspaces.set(match[3], match[1]);
  }
  const under = (path) => files.filter((file) => file === path || file.startsWith(`${path}/`));
  // An import names a file without its extension.
  const near = (path) =>
    under(path).length > 0 || files.some((file) => file.startsWith(`${path}.`));
  return { files, workspaces, under, near };
}

/** The path itself when a file sits at or under it, else its longest such prefix. */
function existing(index, path) {
  const parts = path.split('/');
  while (parts.length > 2 && index.under(parts.join('/')).length === 0) parts.pop();
  return parts.join('/');
}

/** Where a literal climb lands: from the test's folder, or by the workspace it names. */
function landOf(index, testFile, base, segments) {
  if (base) return posix.join(posix.dirname(testFile), ...segments);
  for (let i = 1; i < segments.length; i += 1) {
    const workspace = index.workspaces.get(segments[i]);
    const parent = segments[i - 1];
    if (workspace && (parent === '..' || workspace === `${parent}/${segments[i]}`)) {
      const tail = [];
      for (const segment of segments.slice(i + 1)) {
        if (segment === '..' || segment === '.') break;
        tail.push(segment);
      }
      return posix.join(workspace, ...tail);
    }
  }
  return undefined;
}

/** A string or template's path, or undefined when it is no path into a workspace. */
function stringPath(index, testFile, text) {
  const body = text.slice(1, -1);
  const based = /^\$\{(__dirname|import\.meta\.dirname)\}\//.exec(body);
  const rest = based ? body.slice(based[0].length) : body.replace(/^\$\{[^}]*\}\//, '');
  const path = rest.split('${')[0];
  const fromRoot = /^(?:\.\.?\/)*(((?:apps|packages)\/)([^/]+).*)$/.exec(path);
  if (fromRoot && index.workspaces.get(fromRoot[3]) === `${fromRoot[2]}${fromRoot[3]}`) {
    return fromRoot[1];
  }
  if (!/^\.\.?\//.test(path)) return undefined;
  const local = posix.join(posix.dirname(testFile), path);
  if (based || index.near(local)) return local;
  return landOf(index, testFile, undefined, path.split('/').filter(Boolean));
}

/**
 * A run of literal arguments as path segments; a `fill('..')` spread gives its `..`s. An item
 * that starts with `/` (a URL in a list of cases) is no path segment: the run stops there.
 */
function runSegments(run) {
  const segments = [];
  for (const [item] of run.matchAll(new RegExp(RUN_ITEM, 'g'))) {
    const fill = /^\.\.\.Array\((\d+)\)/.exec(item);
    if (fill) segments.push(...Array(Number(fill[1])).fill('..'));
    else if (item.startsWith('/', 1)) break;
    else segments.push(...item.slice(1, -1).split('/').filter(Boolean));
  }
  return segments;
}

/** Every path of another workspace that `source` (the test `testFile`) names. */
export function crossReads(index, testFile, source) {
  const own = workspaceOf(testFile);
  const found = new Set();
  const keep = (path) => {
    if (!path || path.startsWith('..')) return;
    const workspace = workspaceOf(path);
    if (workspace && workspace !== own) found.add(existing(index, path));
  };
  for (const [text] of source.matchAll(LITERAL)) keep(stringPath(index, testFile, text));
  for (const [run, base] of source.matchAll(RUN)) {
    const items = base ? run.slice(run.indexOf(',') + 1) : run;
    keep(landOf(index, testFile, base, runSegments(items)));
  }
  return [...found];
}

/** The script's `need` and `needApi` lines, their regex expanded from the script's variables. */
export function readerList(script) {
  const vars = new Map();
  const expand = (text) => text.replace(/\$\{?(\w+)\}?/g, (_, name) => vars.get(name) ?? '');
  const value = (single, double) => (single !== undefined ? single : expand(double));
  const need = [];
  const needApi = [];
  for (const line of script.split(/\r?\n/)) {
    const assign = /^(\w+)=(?:'([^']*)'|"([^"]*)")$/.exec(line);
    if (assign) vars.set(assign[1], value(assign[2], assign[3]));
    const entry = /^(need|needApi) (?:'([^']*)'|"([^"]*)") (\S+)$/.exec(line);
    if (entry) {
      const pattern = value(entry[2], entry[3]);
      (entry[1] === 'need' ? need : needApi).push({
        pattern,
        re: new RegExp(pattern),
        target: entry[4],
      });
    }
  }
  return { need, needApi };
}

/** Workspace folder → the workspace folders it depends on, directly or not. */
function dependsOn(index) {
  const names = new Map();
  const direct = new Map();
  for (const folder of index.workspaces.values()) {
    const manifest = JSON.parse(readFileSync(join(ROOT, folder, 'package.json'), 'utf8'));
    names.set(manifest.name, folder);
    direct.set(
      folder,
      Object.keys({
        ...manifest.dependencies,
        ...manifest.devDependencies,
        ...manifest.peerDependencies,
      }),
    );
  }
  const closure = (folder, seen = new Set()) => {
    for (const name of direct.get(folder) ?? []) {
      const dep = names.get(name);
      if (dep && !seen.has(dep)) closure(dep, seen.add(dep));
    }
    return seen;
  };
  return { names, closure };
}

/** True when a change under `path` runs `testFile` between commits. */
function covered(index, graph, list, testFile, path) {
  const own = workspaceOf(testFile);
  const target = workspaceOf(path);
  if (target !== 'apps/api' && graph.closure(own).has(target)) return true;
  const files = index.under(path);
  const all = (re) => files.length > 0 && files.every((file) => re.test(file));
  if (list.need.some(({ re, target: name }) => graph.names.get(name) === own && all(re)))
    return true;
  return list.needApi.some(
    ({ re, target: file }) => posix.join('apps/api', file) === testFile && all(re),
  );
}

test('the script lists every test that reads another workspace without a dependency on it', () => {
  const index = repoIndex(repoFiles());
  const graph = dependsOn(index);
  const list = readerList(readFileSync(SCRIPT, 'utf8'));
  assert.ok(
    list.need.length > 0 && list.needApi.length > 0,
    `no need/needApi line read out of ${SCRIPT}`,
  );
  const missed = [];
  for (const file of index.files.filter((path) => TEST_FILE.test(path))) {
    const source = readFileSync(join(ROOT, file), 'utf8');
    if (!READ_CALL.test(source)) continue;
    for (const path of crossReads(index, file, source)) {
      if (!covered(index, graph, list, file, path)) missed.push(`${file} reads ${path}`);
    }
  }
  assert.deepEqual(missed, [], `add a need line to ${SCRIPT} for:\n${missed.join('\n')}`);
});

test('the scan sees each form a cross-workspace path takes', () => {
  const index = repoIndex([
    'apps/api/package.json',
    'apps/api/src/modules/matches/matches.service.ts',
    'apps/web-admin/package.json',
    'apps/web-admin/app/display/[matchId]/page.tsx',
    'apps/web-public/package.json',
    'apps/web-staff/package.json',
    'packages/i18n/package.json',
    'packages/i18n/src/messages/en/index.ts',
    'packages/types/package.json',
    'packages/types/src/legal.ts',
    'packages/ui/package.json',
    'packages/ui/src/types/match-events.ts',
    'packages/db/package.json',
    'packages/db/migrations/0001_init.sql',
  ]);
  const reads = (file, source) => crossReads(index, file, source);
  const staff = 'apps/web-staff/src/lib/x.test.ts';
  assert.deepEqual(
    reads(staff, `read('..', '..', 'api', 'src', 'modules', 'matches', 'matches.service.ts')`),
    ['apps/api/src/modules/matches/matches.service.ts'],
  );
  assert.deepEqual(
    reads(
      'apps/web-public/app/e/[e]/m/[m]/d/x.test.ts',
      `join(__dirname, ...Array(7).fill('..'), 'web-admin', 'app', 'display')`,
    ),
    ['apps/web-admin/app/display'],
  );
  assert.deepEqual(
    reads(
      'packages/types/src/x.test.ts',
      'readFileSync(`${__dirname}/../../i18n/src/messages/${locale}/index.ts`)',
    ),
    ['packages/i18n/src/messages'],
  );
  assert.deepEqual(reads(staff, `join(REPO_ROOT, 'packages', 'types', 'src', 'legal.ts')`), [
    'packages/types/src/legal.ts',
  ]);
  assert.deepEqual(
    reads('packages/ui/src/utils/x.test.ts', `resolve(__dirname, '../../../db/migrations')`),
    ['packages/db/migrations'],
  );
  assert.deepEqual(
    reads(staff, `const ROOTS = ['apps/web-admin/app', 'packages/i18n/src/nowhere']`),
    ['apps/web-admin/app', 'packages/i18n/src'],
  );
  // Its own workspace, a URL and an import that stays home are no reads of another workspace.
  assert.deepEqual(
    reads('packages/ui/src/hooks/x.test.ts', `import type { R } from '../types/match-events';`),
    [],
  );
  assert.deepEqual(
    reads(staff, `it.each(['/display', '/display/match-1/../../api/v1/version'])`),
    [],
  );
});

test('the list is read out of the script, its variables expanded', () => {
  const list = readerList(
    [
      "A='^packages/x/'",
      'A="$A|^apps/y/"',
      'need "$A" @myclash/i18n',
      "need '^tests/' @myclash/web-staff",
      "needApi '^\\.github/' src/a.test.ts",
      'need() { if has "$1"; then TESTS+=("$2"); fi; }',
    ].join('\n'),
  );
  assert.deepEqual(
    list.need.map(({ pattern, target }) => [pattern, target]),
    [
      ['^packages/x/|^apps/y/', '@myclash/i18n'],
      ['^tests/', '@myclash/web-staff'],
    ],
  );
  assert.deepEqual(
    list.needApi.map(({ pattern, target }) => [pattern, target]),
    [['^\\.github/', 'src/a.test.ts']],
  );
});
