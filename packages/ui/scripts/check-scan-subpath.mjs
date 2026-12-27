/**
 * The camera scanner stays behind `@myclash/ui/scan`, the TV's team lines behind
 * `@myclash/ui/team-show`, and the presentation of a final behind `@myclash/ui/presentation`.
 *
 * Run by `@myclash/ui`'s own build (it lives here, not in /scripts, because the web Dockerfiles copy only packages), right after tsc, because a vitest test cannot see
 * the dist it is part of (turbo's `^build` does not build the package's own dist first).
 * Four promises, all invisible to the typechecker:
 *   1. `dist/scan/decoder.js` still loads jsQR with a dynamic `import('jsqr')`. Compiled as
 *      `require` it would put ~13KB in every page of every app that reaches the subpath.
 *   2. `dist/index.js` (the root barrel, shipped to every app) never mentions the scanner.
 *   3. No file the root barrel reaches requires the team lines (slice 4, call 28): a walk of the
 *      require graph from `dist/index.js` through every relative `require`, so a leak through any
 *      root module is seen, not only through the two a text test would read. No file reached may
 *      require a path into `dist/team-show/`, nor `@myclash/types/team-swap`,
 *      `@myclash/types/lineups`, `@myclash/types/duels` (slice 6: the duel strip and "next") or
 *      `@myclash/types/seat-weapons` (slice 7c: the corner's weapon label), whose values the
 *      lines carry (`packages/ui` takes only types from them, which compile to nothing), nor the
 *      subpath by its own name (`@myclash/ui/team-show`). Nor may any require the API's series
 *      sums (`SERVER_ONLY`: `@myclash/types/series-board`, slice 6).
 *   4. The same for the presentation (ruling 1824): no path into `dist/presentation/`, nor the
 *      values of `@myclash/types/presentation`. The root holds which step to show
 *      (`utils/shown-step`), and the slot's types compile to nothing.
 * `packages/types/scripts/check-root-barrel.mjs` holds a second copy of this require walk, for the
 * types root: the Docker builds copy packages only, so the walk cannot live in /scripts, and no
 * package imports another's script. A fix to the walk here is owed there too.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Packages only the API loads (slice 6, review B8 I2): the series' sums. A CommonJS module ships
 * whole, so the root reaching one puts the server's code on every page of every app. What a
 * screen prints of a board is `@myclash/types/screen-board`'s, which the root may reach.
 */
export const SERVER_ONLY = ['@myclash/types/series-board'];

/** Packages whose values only the team lines may load, and the lines' own subpath by name. */
export const TEAM_SHOW_ONLY = [
  '@myclash/types/team-swap',
  '@myclash/types/lineups',
  '@myclash/types/duels',
  '@myclash/types/seat-weapons',
  '@myclash/ui/team-show',
];

/** The folders of the dist that only their own subpath may load, with the names they are loaded by. */
const OFF_THE_ROOT = [
  { folder: 'team-show', what: 'the team lines', names: TEAM_SHOW_ONLY },
  {
    folder: 'presentation',
    what: 'the presentation',
    names: ['@myclash/ui/presentation', '@myclash/types/presentation'],
  },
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
export function checkRootWalk(distDir) {
  const problems = [];
  const seen = new Set();
  const queue = [join(distDir, 'index.js')];
  while (queue.length > 0) {
    const file = queue.shift();
    if (seen.has(file) || !existsSync(file)) continue;
    seen.add(file);
    const where = relative(distDir, file).split(sep).join('/');
    for (const [, specifier] of readFileSync(file, 'utf8').matchAll(REQUIRE)) {
      if (SERVER_ONLY.includes(specifier)) {
        problems.push(
          `dist/${where} requires ${specifier}: the API's code must stay off the root.`,
        );
        continue;
      }
      const named = OFF_THE_ROOT.find(({ names }) =>
        names.some((name) => specifier === name || specifier.startsWith(`${name}/`)),
      );
      if (named) {
        problems.push(`dist/${where} requires ${specifier}: only @myclash/ui/${named.folder} may.`);
        continue;
      }
      if (!specifier.startsWith('.')) continue;
      const target = resolveRequire(file, specifier);
      if (target === null) continue;
      const inside = OFF_THE_ROOT.find(({ folder }) =>
        target.startsWith(join(distDir, folder) + sep),
      );
      if (inside) {
        problems.push(
          `dist/${where} requires ${specifier}: ${inside.what} must stay off the root.`,
        );
        continue;
      }
      queue.push(target);
    }
  }
  return problems;
}

/** Returns the list of broken promises; empty when the dist is as promised. */
export function checkUiScanSubpath(distDir) {
  const problems = [];
  const decoderPath = join(distDir, 'scan', 'decoder.js');
  const indexPath = join(distDir, 'index.js');
  if (!existsSync(decoderPath)) {
    problems.push(`${decoderPath} is missing: the build did not emit the scanner.`);
  } else if (!/\bimport\(\s*['"]jsqr['"]\s*\)/u.test(readFileSync(decoderPath, 'utf8'))) {
    problems.push(`${decoderPath} has no dynamic import('jsqr'): the decoder is no longer lazy.`);
  }
  if (!existsSync(indexPath)) {
    problems.push(`${indexPath} is missing.`);
  } else if (/scan/iu.test(readFileSync(indexPath, 'utf8'))) {
    problems.push(
      `${indexPath} mentions the scanner: it must only be reachable from @myclash/ui/scan.`,
    );
  }
  return [...problems, ...checkRootWalk(distDir)];
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const problems = checkUiScanSubpath(join(process.cwd(), 'dist'));
  for (const problem of problems) console.error(problem);
  process.exit(problems.length === 0 ? 0 : 1);
}
