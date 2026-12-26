/**
 * rules-change-readers.test.ts
 *
 * The public and pad dictionaries (`surfaces/public.ts`, `surfaces/staff.ts`) do not hold
 * `common.rulesChange` (see `messages/en/rules-change.ts`). Only the server dictionary does. So in
 * web-public and web-staff the rules-change words may only be read on the server: a client
 * component that reads them prints the raw key, and `t-key-references` cannot see that (it
 * resolves keys against the whole English dictionary).
 *
 * The rule, over the apps' source and `packages/ui/src` (its components render in both apps; test
 * files left out):
 *   - A READER is a file that names `common.rulesChange`, or imports `@myclash/types/rules-change`
 *     or `@myclash/types/forfeit-rules-change` (the two modules that name those keys). A mention
 *     in a comment or a type-only import counts too: the check errs on the strict side.
 *   - Every reader is on ALLOWED_READERS, by path, and every allowed path is a reader today.
 *   - No file in the readers' upward import closure (the readers, the files that import them,
 *     and so on, through relative and `@/` imports; type-only imports carry no code and do not
 *     count) says 'use client'. In Next a module imported by a client module is client code, so
 *     this closure is exactly where the words could reach the browser.
 */

import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve as resolvePath } from 'node:path';

function findRepoRoot(): string {
  let cur = process.cwd();
  for (let i = 0; i < 6; i++) {
    try {
      statSync(join(cur, 'apps'));
      return cur;
    } catch {
      const parent = dirname(cur);
      if (parent === cur) break;
      cur = parent;
    }
  }
  throw new Error('Could not locate repo root (no apps/ directory found going up from cwd)');
}

const REPO_ROOT = findRepoRoot();
const APPS = ['apps/web-public', 'apps/web-staff'];
const UI_SRC = 'packages/ui/src';
const NOTICE_DIR = 'apps/web-public/app/e/[eventSlug]/t/[tournamentSlug]';

// The Tournament page's rules-changes notice: worded on the server (`getServerT`, page.tsx).
const ALLOWED_READERS = [`${NOTICE_DIR}/rules-changes-notice.ts`];

const SKIP_DIRS = new Set(['node_modules', '.next', 'dist', 'dist-test', '.turbo', 'coverage']);
const READER_RE = /common\.rulesChange\b|['"]@myclash\/types\/(?:forfeit-)?rules-change['"]/;
// `import type … from` and `export type … from` are erased at build: they carry no code, so they
// do not make a module client code (client components take `BracketSlot` from tournament-data.ts this way).
const TYPE_ONLY_RE = /\b(?:import|export)\s+type\b[^;]*;/g;
const IMPORT_RE = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(['"])([^'"]+)\1/g;
const USE_CLIENT_RE = /^\s*['"]use client['"];?\s*$/m;
const EXTENSIONS = ['', '.ts', '.tsx', '/index.ts', '/index.tsx'];

function* walk(dir: string): Generator<string> {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return;
  }
  for (const entry of entries) {
    if (SKIP_DIRS.has(entry)) continue;
    const p = join(dir, entry);
    if (statSync(p).isDirectory()) yield* walk(p);
    else if (/\.tsx?$/.test(entry) && !/\.(test|spec)\.tsx?$/.test(entry)) yield p;
  }
}

const rel = (abs: string): string => relative(REPO_ROOT, abs).split('\\').join('/');

const texts = new Map<string, string>();
// The `@/` alias of both apps is `./src/*` (their tsconfig `paths`).
const srcRootOf = new Map<string, string>();
for (const app of APPS) {
  for (const sub of ['app', 'src']) {
    for (const file of walk(resolvePath(REPO_ROOT, app, sub))) {
      texts.set(file, readFileSync(file, 'utf8'));
      srcRootOf.set(file, resolvePath(REPO_ROOT, app, 'src'));
    }
  }
}
// A ui component that read the words would print the raw key in either app (no ui file today).
for (const file of walk(resolvePath(REPO_ROOT, UI_SRC))) {
  texts.set(file, readFileSync(file, 'utf8'));
  srcRootOf.set(file, resolvePath(REPO_ROOT, UI_SRC));
}
assert.ok(texts.size > 100, `scanned only ${texts.size} files: the app roots moved`);

function resolveImport(from: string, spec: string): string | null {
  let base: string;
  if (spec.startsWith('.')) base = resolvePath(dirname(from), spec);
  else if (spec.startsWith('@/')) base = resolvePath(srcRootOf.get(from)!, spec.slice(2));
  else return null;
  for (const ext of EXTENSIONS) if (texts.has(base + ext)) return base + ext;
  return null;
}

const importers = new Map<string, Set<string>>();
for (const [file, text] of texts) {
  for (const m of text.replace(TYPE_ONLY_RE, '').matchAll(IMPORT_RE)) {
    const target = resolveImport(file, m[2]!);
    if (!target) continue;
    if (!importers.has(target)) importers.set(target, new Set());
    importers.get(target)!.add(file);
  }
}

const readers = [...texts].filter(([, text]) => READER_RE.test(text)).map(([file]) => file);
assert.deepEqual(
  readers.map(rel).sort(),
  [...ALLOWED_READERS].sort(),
  'a web-public, web-staff or ui file reads the rules-change words: they are not in the public and ' +
    'pad dictionaries, so read them on the server only and add the file to ALLOWED_READERS',
);

const closure = new Set<string>(readers);
const queue = [...readers];
while (queue.length > 0) {
  for (const importer of importers.get(queue.pop()!) ?? []) {
    if (closure.has(importer)) continue;
    closure.add(importer);
    queue.push(importer);
  }
}
// The walk up must reach the page that renders the notice, or it resolved no import.
assert.ok(
  closure.has(resolvePath(REPO_ROOT, NOTICE_DIR, '(tournament)', 'page.tsx')),
  `the import walk did not reach the Tournament page: ${[...closure].map(rel).join(', ')}`,
);

const clientFiles = [...closure].filter((file) => USE_CLIENT_RE.test(texts.get(file)!)).map(rel);
assert.deepEqual(
  clientFiles,
  [],
  'client code reaches a reader of the rules-change words, which the public and pad ' +
    'dictionaries do not hold: the screen would show the raw key',
);

console.log(
  `rules-change readers: ${readers.length} reader(s), ${closure.size} file(s) up the imports, ` +
    `none client, over ${texts.size} files`,
);
