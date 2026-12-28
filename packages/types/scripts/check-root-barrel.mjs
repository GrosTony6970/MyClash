/**
 * The rules-lock code and the API's series sums stay off the `@myclash/types` root barrel.
 *
 * Run by `@myclash/types`' own build, right after tsc, as
 * `packages/ui/scripts/check-scan-subpath.mjs` is by ui's: a vitest test cannot see the dist it is
 * part of. The package compiles to CommonJS, so the root cannot be tree-shaken: a page that
 * touches `@myclash/types` ships every module the root's require graph reaches. The rules-lock
 * modules (`rules-change`, `forfeit-rules-change`: the change paths, the refusal codes, the change
 * lines) are for the API and the ruleset screens, which load them through their own subpaths; the
 * root re-exports their types only, which compile to nothing. `series-board` (a duel bout's points,
 * slice 6) is the server's: a screen prints a board through `screen-board`. `presentation` is for the
 * API, the TV and the pad, `medal-count` for the API and a Fighter's profile, and `recap` for the API and the
 * recap's own page: no other page of an
 * app needs them. `corrected-hits` is for the API, the bout's page and `packages/ui`, each by its
 * subpath. `was-fought` is for the API and the bout's page. The walk follows every
 * relative `require` from `dist/index.js`, so a value import from any root module is seen, not only
 * one in the barrel. No file reached may require any of these modules, by path or by its subpath
 * name, and every relative `require` must resolve to a file: one that does not would hide what
 * lies past it.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The modules only their own subpaths may load. */
export const OFF_ROOT = [
  'rules-change',
  'forfeit-rules-change',
  'series-board',
  'presentation',
  'medal-count',
  'recap',
  'corrected-hits',
  'was-fought',
];

const REQUIRE = /\brequire\(\s*["']([^"']+)["']\s*\)/gu;

/** The emitted file a relative `require` loads; null when none is there. */
function resolveRequire(fromFile, specifier) {
  const base = resolve(dirname(fromFile), specifier);
  const found = [base, `${base}.js`, join(base, 'index.js')].find(
    (path) => path.endsWith('.js') && existsSync(path),
  );
  return found ?? null;
}

/** The broken promises of the root's require graph: each names the file and what it requires. */
export function checkRootBarrel(distDir) {
  const index = join(distDir, 'index.js');
  if (!existsSync(index)) return [`${index} is missing.`];
  const offFiles = new Set(OFF_ROOT.map((name) => join(distDir, `${name}.js`)));
  const offNames = OFF_ROOT.map((name) => `@myclash/types/${name}`);
  const problems = [];
  const seen = new Set();
  const queue = [index];
  while (queue.length > 0) {
    const file = queue.shift();
    if (seen.has(file)) continue;
    seen.add(file);
    const where = relative(distDir, file).split(sep).join('/');
    for (const [, specifier] of readFileSync(file, 'utf8').matchAll(REQUIRE)) {
      const target = specifier.startsWith('.') ? resolveRequire(file, specifier) : null;
      if (offNames.includes(specifier) || offFiles.has(target)) {
        problems.push(
          `dist/${where} requires ${specifier}: a subpath-only module must stay off the root.`,
        );
      } else if (specifier.startsWith('.') && target === null) {
        problems.push(
          `dist/${where} requires ${specifier}, which is no file: the walk stops there.`,
        );
      } else if (target !== null) {
        queue.push(target);
      }
    }
  }
  return problems;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const problems = checkRootBarrel(join(process.cwd(), 'dist'));
  for (const problem of problems) console.error(problem);
  process.exit(problems.length === 0 ? 0 : 1);
}
