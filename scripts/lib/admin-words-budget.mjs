/**
 * Weighs the words a page of web-admin loads (ruling 1085), for `check-bundle-budgets.mjs`.
 *
 * The words are files of their own, loaded by `import()` after the page's code, and no manifest of
 * Next names them. A budget that read the manifests alone would go down by 240 KB and never look at
 * a word again. So a word file carries its name (`exports.id = "words:fr:organizer.swiss"`,
 * `packages/i18n/scripts/write-words.mjs`), the minifier keeps it, and the chunk is found by it.
 *
 * What it refuses, besides a weight above its ceiling:
 *  - a group of the map with no chunk: the build lost words, or the mark, and would weigh nothing;
 *  - a mark in a chunk every page loads: words are back in the layout, in every language.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

import { walkAllFiles } from './repo-scan.mjs';

const LOCALES = ['en', 'fr'];
const MARK = /words:(?:en|fr):[\w.]+/g;

/** The map the build used: `packages/i18n/dist`, because a build of the app reads that one. */
export function builtRoutes() {
  const file = join(process.cwd(), 'packages', 'i18n', 'dist', 'surfaces', 'admin-routes.js');
  return createRequire(import.meta.url)(file).ADMIN_ROUTE_WORDS;
}

/** Each mark, with the chunks that hold it. */
function markedChunks(chunksDir) {
  const chunks = new Map();
  const files = walkAllFiles(chunksDir, { missingRoot: 'empty' });
  for (const file of files.filter((path) => path.endsWith('.js'))) {
    for (const mark of new Set(readFileSync(file, 'utf8').match(MARK) ?? [])) {
      chunks.set(mark, [...(chunks.get(mark) ?? []), file]);
    }
  }
  return chunks;
}

const weightOf = (files) =>
  [...new Set(files)].reduce((sum, file) => sum + gzipSync(readFileSync(file)).byteLength, 0);

/** Of several `{ bytes }`, the one that weighs most. */
const heaviest = (weights) => weights.reduce((a, b) => (b.bytes > a.bytes ? b : a));

/** What is wrong with the build itself, before any weight. */
function buildFaults(name, chunks, groups, everyPage) {
  const wanted = LOCALES.flatMap((locale) =>
    ['core', ...groups].map((group) => `words:${locale}:${group}`),
  );
  const missing = wanted.filter((mark) => !chunks.has(mark));
  const shipped = [...chunks]
    .filter(([, files]) => files.some((file) => everyPage.has(file)))
    .map(([mark]) => mark);
  return [
    ...(missing.length > 0
      ? [
          `${name}: no chunk holds ${missing.slice(0, 5).join(', ')} (${missing.length} in all). ` +
            'Run: pnpm --filter @myclash/i18n build, then pnpm perf:bundle:build',
        ]
      : []),
    ...(shipped.length > 0
      ? [
          `${name}: ${shipped.slice(0, 5).join(', ')} sits in a chunk every page loads. Only ` +
            'apps/web-admin/src/i18n/load-words.ts loads words, with import().',
        ]
      : []),
  ];
}

/**
 * The words of a page load: `core` in the heavier language, which every page pays, and the heaviest
 * page's own groups, with the median page's beside them for scale. `words` is the budget's `{ routes, coreBytes, routeBytes }`; `everyPage` the
 * chunks the page-load budget weighed already.
 */
export function weighWords({ name, chunksDir, everyPage, words }) {
  const routes = words.routes();
  const lists = Object.entries(routes).map(([route, list]) => ({
    route,
    groups: list.split(' ').filter(Boolean),
  }));
  const chunks = markedChunks(chunksDir);
  const failures = buildFaults(name, chunks, new Set(lists.flatMap((l) => l.groups)), everyPage);
  if (failures.length > 0) return { failures };

  const filesOf = (locale, groups) => groups.flatMap((g) => chunks.get(`words:${locale}:${g}`));
  const weigh = (locale, groups) => ({ locale, bytes: weightOf(filesOf(locale, groups)) });
  const core = heaviest(LOCALES.map((locale) => weigh(locale, ['core'])));
  const pages = lists.map(({ route, groups }) => ({
    route,
    files: groups.length,
    ...heaviest(LOCALES.map((locale) => weigh(locale, groups))),
  }));
  const page = heaviest(pages);
  const median = pages.map(({ bytes }) => bytes).sort((a, b) => a - b)[pages.length >> 1];
  const logs = [
    `${name}: the words of every page (${core.locale}) are ${core.bytes} bytes gzip (budget ${words.coreBytes}).`,
    `${name}: the heaviest page's own words, ${page.route} (${page.locale}, ${page.files} files), are ` +
      `${page.bytes} bytes gzip (budget ${words.routeBytes}); the median page's are ${median}.`,
  ];
  if (core.bytes > words.coreBytes) {
    failures.push(
      `${name}: the words of every page are ${core.bytes} bytes gzip, above ${words.coreBytes}. A ` +
        'group that packages/ui, packages/types or the root layout names goes on every page: ' +
        'ADMIN_CORE_WORDS in packages/i18n/src/surfaces/admin-routes.ts lists them.',
    );
  }
  if (page.bytes > words.routeBytes) {
    failures.push(
      `${name}: the words of ${page.route} are ${page.bytes} bytes gzip, above ${words.routeBytes}.`,
    );
  }
  return { failures, logs, core };
}
