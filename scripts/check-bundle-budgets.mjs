#!/usr/bin/env node
/**
 * Gzip budgets for the JavaScript each app ships.
 *
 * ── What a Next budget weighs, and why it is the union ──────────────────────
 * `build-manifest.json`'s `rootMainFiles` is the root shell: the shared chunks
 * every route loads. It is only half of what a page load pulls. The other half
 * is the root layout's own client module graph, which Next records as
 * `entryJSFiles` in each route's `page_client-reference-manifest.js`. The two
 * sets are disjoint — measured across all three apps, zero chunks in common —
 * so a shell-only budget cannot see anything the layout drags in.
 *
 * It missed two large ones. `packages/ui` pulled lucide-react's whole
 * 2,011-icon barrel (188 KB gzip) and every app's I18nProvider pulled the
 * entire EN+FR dictionary (181 KB gzip). Both sat in the layout entry, so both
 * were downloaded on every page load of every app, and the shell budgets stayed
 * green through all of it — the icon barrel's own source comment cited exactly
 * that to argue the cost did not matter. Both were found by hand and fixed
 * (209766a5, 34ab639e); neither was found by this file.
 *
 * So `page-load` budgets weigh the UNION. That is the figure a visitor pays.
 *
 * The union has a third half: the global error page's own `entryJSFiles`. Next
 * puts that page in every route's payload, so every HTML page names its chunks.
 * The budget weighed only the shell and the layout, and missed one: each
 * app's `app/global-error.tsx` imported the `@myclash/i18n` root, so every page
 * of web-public loaded ~188 KB gzip and every pad page ~235 KB gzip of
 * dictionary while both budgets stayed green.
 *
 * ── Why there is no separate shell budget ───────────────────────────────────
 * There were three, one per app, and they are gone. A page-load budget already
 * contains every chunk a shell budget weighed, so the shell figure could only
 * breach after the page-load figure it is a subset of had already breached.
 * What it measured on its own was the React and Next runtime and a route table:
 * across eighteen chunks in three apps, none carried an app-identifying symbol,
 * and four were byte-identical BETWEEN apps. A 400 KB payload injected into a
 * root-layout provider moved the shell figure by zero bytes.
 *
 * That made it a framework-version detector wearing a bundle budget's name —
 * it would go red on all three apps at once on a Next upgrade, and stay green
 * through anything the apps themselves shipped.
 *
 * ── The manifest history this file keeps repeating ──────────────────────────
 * The read used to be `.next/app-build-manifest.json`, which Next 16 removed
 * outright — the `APP_BUILD_MANIFEST` constant and every emission of it are
 * gone from the framework, on both Turbopack and `--webpack`. That read found
 * nothing on every modern build and scored zero as a pass. Both manifest
 * readers below therefore fail loudly on an empty result rather than returning
 * a smaller number, and both are exported so their shape is asserted in a test.
 */
import { existsSync, readFileSync } from 'node:fs';
import { basename, join, relative, sep } from 'node:path';
import { gzipSync } from 'node:zlib';

import { builtRoutes, weighWords } from './lib/admin-words-budget.mjs';
import { entryJsFiles } from './lib/client-reference-manifest.mjs';
import { walkAllFiles } from './lib/repo-scan.mjs';

export { entryJsFiles };

export const budgets = [
  {
    name: 'web-marketing static JavaScript',
    type: 'static',
    root: join('apps', 'web-marketing', 'dist'),
    budgetBytes: 200 * 1024,
  },
  // Shell + root-layout entry + global error page: everything a page load pulls. Re-baselined after
  // the dictionary was split per surface — measured 331,091 / 297,379 / 428,811,
  // budgeted with ~8% headroom. Per app, because they now differ by a lot: the
  // pad reads 480 of 6,418 keys and the organiser workspace 5,257, so one shared
  // ceiling would be slack for two of them and no guard at all for the third.
  // Raised on 2026-11-24 (operator, ruling 967 "Public budget"): 369,358 measured against 360 KiB
  // (718 bytes over) when every public page gained the MCP consent and connected-apps sentences,
  // since each page carries the whole public dictionary. 365 KiB guards against real growth (a
  // library on every page), not against a few sentences.
  // Raised on 2026-12-16 (operator, ruling 1029): Next.js 16.4.6 → 16.5.2 (GHSA-7v27-pfr2-q832,
  // ruling 1027) measured 373,876 against 365 KiB (116 bytes over), Next's own code. 370 KiB.
  // Raised on 2026-12-23 (operator): Sentry 11.12 → 11.29 measured 391,449 against 370 KiB. It adds
  // 15 KB to every page of the three apps: it ships as a few flat files now, and Turbopack cannot
  // leave out the parts nobody calls. 390 KiB.
  // Raised on 2026-12-27 (operator, 2026-12-27): 399,525 measured against 390 KiB (165 bytes over) when
  // the big screen presents the two Fighters of a final (ruling 1824). Two new words in two languages,
  // and which step a TV shows; the scenes are on the TV routes alone. 391 KiB.
  // Raised on 2026-12-28 (operator, "yes up to 450KB"): 400,391 measured against 391 KiB (7 bytes over) when
  // the hit that a replay lights took an outline, and the sentence under a bout's line lost its plural. 392 KiB.
  {
    name: 'web-public every page load',
    type: 'page-load',
    root: join('apps', 'web-public'),
    app: 'web-public',
    budgetBytes: 392 * 1024,
    // The words of the recap's cards are on its own page alone, and those of a replay in the late part of a
    // finished bout's page (`packages/i18n/src/messages/{en,fr}/{recap,replay}.ts`).
    absent: [
      'so that others could fight',
      'pour que les autres combattent',
      'This round has no exchanges.',
      'Cette manche ne compte aucun échange.',
    ],
  },
  // The pad's raised on 2026-10-17 (operator, "Pad budget"): 327,694 measured
  // against 320 KiB when the end decision gained its editions, the headroom
  // spent by the offline bout. 330 KiB gives room for the rest of that slice.
  // Raised on 2026-12-16 (operator, ruling 1029): Next.js 16.5.2 measured 338,231 against
  // 330 KiB (311 bytes over), Next's own code. 335 KiB.
  // Raised on 2026-12-23 (operator): Sentry 11.29 measured 354,919 against 335 KiB, as above. 355 KiB.
  {
    name: 'web-staff every page load',
    type: 'page-load',
    root: join('apps', 'web-staff'),
    app: 'web-staff',
    budgetBytes: 355 * 1024,
  },
  // Every page of web-admin carried the whole dictionary, in English and in French. New sentences,
  // never a library, raised this ceiling five times between 2026-10-20 and 2026-12-23: 460, 470,
  // 475, 500, 525, 550 KiB. Ruling 1085 (operator, 2026-12-23) ended that: a page loads its own
  // words, in one language (measured 538,147 before, 311,393 after). A new sentence now weighs on
  // the pages that show it. Each ceiling below is the measure of that day plus 5%.
  // The page load's raised later that day (operator), by the same rule: 326,188 with Sentry 11.29
  // (15 KB, as above), 1,492 bytes under 320 KiB. 335 KiB. The words' ceilings did not move.
  {
    name: 'web-admin every page load',
    type: 'page-load',
    root: join('apps', 'web-admin'),
    app: 'web-admin',
    budgetBytes: 335 * 1024,
    // Weighed apart, and `core` in the page load too: `scripts/lib/admin-words-budget.mjs`.
    // The bracket is the heaviest page. When it goes over `routeBytes`, do not raise the ceiling: cut
    // `organizer.aiAssistant` finer in DEEPER_GROUPS (`packages/i18n/src/word-groups.ts`).
    words: { routes: builtRoutes, coreBytes: 14 * 1024, routeBytes: 78 * 1024 },
  },
];

/**
 * Every walk in this file is walkAllFiles, never walkRepoFiles.
 *
 * The shared REPO_IGNORED_DIRS excludes `dist` and `.next` — precisely the two
 * directories these budgets weigh. A walk that inherited it would measure a
 * subset of the build and pass, which is this file's own founding bug: it spent
 * its whole life pointed at a directory the site emitted nothing to, reporting
 * "0 bytes gzip" as a pass. repo-scan.test.mjs asserts this file never imports
 * walkRepoFiles, so the mistake cannot be reintroduced by a tidy-up.
 */
const BUILD_OUTPUT = { missingRoot: 'empty' };

function gzipSize(files) {
  return files.reduce((total, file) => total + gzipSync(readFileSync(file)).byteLength, 0);
}

/**
 * The shared client chunks every route loads, from a parsed build-manifest.json.
 *
 * Exported so the manifest shape is asserted in a test rather than discovered
 * the next time Next renames a field — which is the whole history of this file.
 */
export function rootMainJsFiles(manifest) {
  const rootMainFiles = manifest?.rootMainFiles ?? [];
  return [...new Set(rootMainFiles.filter((file) => file.endsWith('.js')))];
}

/**
 * A budget over emitted static assets.
 *
 * ── The anti-vacuity assertion ──────────────────────────────────────────────
 * This budget spent its whole life measuring nothing: it pointed at
 * apps/web-marketing/public, where the hand-written site kept every line of its
 * JavaScript inline in the HTML, so the walk found zero .js files and printed
 * "0 bytes gzip" as a pass on every run. Astro emits real assets to dist/, so
 * the root moved — but the vacuity did not, because zero files still passed.
 *
 * Zero .js files is nonetheless the CORRECT result for this site: Astro inlines
 * its few KB of script. So zero JavaScript is not the failure — an empty scan
 * root is. A root holding no files at all means the walk is pointed at
 * somewhere that is not a build, which is the failure the old root move was
 * really about.
 */
export function checkStaticBudget(budget, { requireBuild = false } = {}) {
  if (!existsSync(budget.root)) {
    const message = `${budget.name}: ${budget.root} does not exist. Build the app first.`;
    return requireBuild ? { failures: [message] } : { warnings: [`${message} Skipping.`] };
  }

  const allFiles = walkAllFiles(budget.root, BUILD_OUTPUT);
  if (allFiles.length === 0) {
    return {
      failures: [
        `${budget.name}: ${budget.root} exists but holds no files at all. ` +
          'A budget over an empty root measures nothing and passes; point it at a real build output.',
      ],
    };
  }

  const jsFiles = allFiles.filter((file) => file.endsWith('.js'));
  const total = gzipSize(jsFiles);
  const logs = [
    `${budget.name}: ${total} bytes gzip across ${jsFiles.length} file(s) of ${allFiles.length} emitted (budget ${budget.budgetBytes}).`,
  ];
  if (jsFiles.length === 0) {
    // Stated rather than silent, so a genuinely inlined site is distinguishable
    // in the log from a budget that has quietly stopped finding anything.
    logs.push(`${budget.name}: no emitted JavaScript — this site inlines its script.`);
  }
  if (total > budget.budgetBytes) {
    return {
      failures: [`${budget.name} is ${total} bytes gzip, above ${budget.budgetBytes}.`],
      logs,
    };
  }
  return { logs };
}

function clientReferenceManifests(dir) {
  return walkAllFiles(dir, BUILD_OUTPUT).filter((path) =>
    path.endsWith('_client-reference-manifest.js'),
  );
}

/**
 * The root layout's and the global error page's entries, both read from ONE page route's
 * manifest: the first, in path order, that names the root layout.
 *
 * Not "whichever manifest names each entry first". Next also builds the global error page as a
 * route of its own, `/_global-error`, served when a render fails. That route has no root layout,
 * so its manifest lists the global error page with Next's router code in a ~7 KB chunk; every
 * page names a ~535 B chunk instead and has the router in its shell. The walk follows the
 * OS's directory order: Windows reached a page first, Linux reached `_global-error` first, and
 * CI weighed ~6.6 KB per app that no page loads.
 *
 * Takes the manifests' source texts in order, read lazily, so the choice is tested without a build.
 */
export function pageEntries(sources, app) {
  for (const source of sources) {
    const layout = entryJsFiles(source, app, 'layout');
    if (layout.length > 0) {
      return { layout, 'global-error': entryJsFiles(source, app, 'global-error') };
    }
  }
  return { layout: [], 'global-error': [] };
}

const byPosixPath = (a, b) => (a.split(sep).join('/') < b.split(sep).join('/') ? -1 : 1);

/**
 * The three parts of a page load (shell, layout, the global error page's own
 * chunks), or the reason they cannot be weighed.
 *
 * Each part fails loudly when it comes back empty. A part that silently
 * resolves to nothing turns the budget into a smaller one that still passes,
 * which is the exact failure the static budget's anti-vacuity assertion exists
 * to prevent — and the reason the shell-only budget never saw the icon barrel.
 */
function pageLoadChunks(budget, requireBuild) {
  const manifestPath = join(budget.root, '.next', 'build-manifest.json');
  if (!existsSync(manifestPath)) {
    const message = `${budget.name}: missing ${manifestPath}. Run next build first.`;
    return requireBuild ? { failures: [message] } : { warnings: [`${message} Skipping.`] };
  }

  const shell = rootMainJsFiles(JSON.parse(readFileSync(manifestPath, 'utf8')));
  if (shell.length === 0) {
    return {
      failures: [
        `${budget.name}: build-manifest.json names no rootMainFiles chunks. ` +
          'Reconcile with scripts/build-app-bundles.mjs, which produces the build this reads.',
      ],
    };
  }

  const manifests = clientReferenceManifests(join(budget.root, '.next', 'server', 'app'));
  const sources = manifests
    .sort(byPosixPath)
    .values()
    .map((path) => readFileSync(path, 'utf8'));
  const entries = pageEntries(sources, budget.app);
  for (const entry of ['layout', 'global-error']) {
    if (entries[entry].length === 0) {
      return {
        failures: [
          `${budget.name}: no page route names "[project]/apps/${budget.app}/app/${entry}" under ` +
            `entryJSFiles. Either the app has no app/${entry}.tsx, or Next has changed the ` +
            'client-reference manifest shape; either way this budget would silently stop ' +
            `weighing what app/${entry} loads on every page.`,
        ],
      };
    }
  }

  return { shell, layout: entries.layout, globalError: entries['global-error'] };
}

/** Shell + root-layout entry + global error page, gzipped: what a visitor pays on every page. */
export function checkPageLoadBudget(budget, { includeNext = false, requireBuild = false } = {}) {
  if (!includeNext) {
    return {
      warnings: [
        `${budget.name}: skipping page-load budget. Pass --include-next after a fresh build.`,
      ],
    };
  }

  const { shell, layout, globalError, failures, warnings } = pageLoadChunks(budget, requireBuild);
  if (failures || warnings) return { failures, warnings };

  // One chunk is weighed once, whichever parts name it: the global error page repeats the
  // layout's chunks, and Next may list a shell chunk in either entry. Each part counts only
  // the chunks no earlier part named.
  const weighed = new Set();
  const newPaths = (paths) => paths.filter((path) => !weighed.has(path) && weighed.add(path));
  const chunkPath = (chunk) => join(budget.root, '.next', 'static', 'chunks', chunk);
  const parts = {
    shell: newPaths(shell.map((asset) => join(budget.root, '.next', asset))),
    layout: newPaths(layout.map(chunkPath)),
    globalError: newPaths(globalError.map(chunkPath)),
  };
  // A chunk a manifest names and the build did not write would weigh 0 bytes and pass: a stale
  // or half-written build. Said, never skipped.
  const missing = [...weighed].filter((path) => !existsSync(path));
  if (missing.length > 0) {
    return {
      failures: [
        `${budget.name}: the manifests name ${missing.length} chunk(s) the build did not write ` +
          `(${missing.map((path) => relative(budget.root, path)).join(', ')}). Build again.`,
      ],
    };
  }
  return pageLoadVerdict(budget, parts, [...weighed]);
}

/** The weight of a page load, with the words every page loads when the app splits them by page. */
function pageLoadVerdict(budget, parts, files) {
  const words = budget.words
    ? weighWords({
        name: budget.name,
        chunksDir: join(budget.root, '.next', 'static', 'chunks'),
        everyPage: new Set(files),
        words: budget.words,
      })
    : { failures: [], logs: [], core: null };
  if (!words.logs) return { failures: words.failures };

  const total = gzipSize(files) + (words.core?.bytes ?? 0);
  const logs = [
    `${budget.name}: ${total} bytes gzip across ${files.length} chunk(s) ` +
      `(${parts.shell.length} shell + ${parts.layout.length} layout + ` +
      `${parts.globalError.length} global-error${words.core ? ', and the words of every page' : ''}, ` +
      `budget ${budget.budgetBytes}).`,
    ...words.logs,
  ];
  const failures = [...words.failures, ...sentencesThatLeaked(budget, files)];
  if (total > budget.budgetBytes) {
    failures.push(`${budget.name} is ${total} bytes gzip, above ${budget.budgetBytes}.`);
  }
  return failures.length > 0 ? { failures, logs } : { logs };
}

/** `absent`: a sentence of each page that loads its words by itself, and that no other page may load. */
function sentencesThatLeaked({ name, absent = [] }, files) {
  return files.flatMap((file) => {
    const text = readFileSync(file, 'utf8');
    return absent
      .filter((sentence) => text.includes(sentence))
      .map(
        (sentence) => `${name}: ${basename(file)} holds "${sentence}", a word of one page alone.`,
      );
  });
}

// ── CLI ──────────────────────────────────────────────────────────────────────
// Guarded so the test file can import the checks without running a scan.
const invokedDirectly = process.argv[1] && process.argv[1].endsWith('check-bundle-budgets.mjs');
if (invokedDirectly) {
  // The two flags are independent. `--require-build` used to imply
  // `--include-next`, which left no way to say "the static build must exist"
  // without also demanding three Next builds — and that is exactly what CI
  // needs, since the Lint job builds the marketing site and nothing else.
  const requireBuild = process.argv.includes('--require-build');
  const includeNext = process.argv.includes('--include-next');
  const options = { includeNext, requireBuild };

  const failures = [];
  for (const budget of budgets) {
    const check = budget.type === 'static' ? checkStaticBudget : checkPageLoadBudget;
    const result = check(budget, options);
    for (const line of result.logs ?? []) console.log(line);
    for (const line of result.warnings ?? []) console.warn(line);
    failures.push(...(result.failures ?? []));
  }

  if (failures.length > 0) {
    console.error(
      ['Bundle budget check failed:', ...failures.map((failure) => `- ${failure}`)].join('\n'),
    );
    process.exitCode = 1;
  } else {
    console.log('Bundle budget checks passed.');
  }
}
