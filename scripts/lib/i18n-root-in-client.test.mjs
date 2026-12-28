/**
 * No module that ships to a browser imports the `@myclash/i18n` root: the fixture rules of the
 * walk, then the three real apps. Runs under `pnpm test:scripts`.
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { i18nRootInClient } from './i18n-root-in-client.mjs';

const ROOT_READ = "import { createTranslator, getMessages } from '@myclash/i18n';\n";

function fixtureApp(files) {
  const appRoot = mkdtempSync(join(tmpdir(), 'myclash-i18n-root-'));
  for (const [path, body] of Object.entries(files)) {
    const absolute = join(appRoot, ...path.split('/'));
    mkdirSync(join(absolute, '..'), { recursive: true });
    writeFileSync(absolute, body);
  }
  return appRoot;
}

const findingsOf = (appRoot) =>
  i18nRootInClient(appRoot).findings.map((path) => path.split('/').pop());

test('a module with no directive that a client page imports is a browser module', () => {
  const appRoot = fixtureApp({
    'app/people/page.tsx': "'use client';\nimport { Header } from '../_components/Header';\n",
    'app/_components/Header.tsx': `/** A header. */\n${ROOT_READ}export const Header = 1;\n`,
  });
  assert.deepEqual(findingsOf(appRoot), ['Header.tsx']);
});

test('a server-only module may read the root', () => {
  const appRoot = fixtureApp({
    'app/page.tsx': `${ROOT_READ}import { Card } from './Card';\n`,
    'app/Card.tsx': ROOT_READ,
    'app/global-error.tsx': "'use client';\nexport default function GlobalError() {}\n",
  });
  assert.deepEqual(findingsOf(appRoot), []);
});

test('type-only imports, /runtime and a surface pass in a browser module', () => {
  const appRoot = fixtureApp({
    'app/global-error.tsx':
      "'use client';\n" +
      "import type { Locale } from '@myclash/i18n';\n" +
      "import { type TranslationValues } from '@myclash/i18n';\n" +
      "import { createTranslator } from '@myclash/i18n/runtime';\n" +
      "import { messages } from '@myclash/i18n/public';\n",
  });
  assert.deepEqual(findingsOf(appRoot), []);
});

test('type-only re-exports of the root pass in a browser module', () => {
  const appRoot = fixtureApp({
    'app/global-error.tsx':
      "'use client';\n" +
      "export { type Locale, type TranslationValues } from '@myclash/i18n';\n" +
      "export type { Messages } from '@myclash/i18n';\n",
  });
  assert.deepEqual(findingsOf(appRoot), []);
});

test('a value re-export of the root is a finding', () => {
  const appRoot = fixtureApp({
    'app/global-error.tsx': "'use client';\nexport { type Locale, t } from '@myclash/i18n';\n",
  });
  assert.deepEqual(findingsOf(appRoot), ['global-error.tsx']);
});

test('instrumentation-client.ts ships with no directive, and the walk starts there too', () => {
  const appRoot = fixtureApp({
    'instrumentation-client.ts': "import { Boot } from './src/boot';\n",
    'src/boot.ts': ROOT_READ,
    'app/global-error.tsx': "'use client';\nexport default function GlobalError() {}\n",
  });
  assert.deepEqual(findingsOf(appRoot), ['boot.ts']);
});

test('a directive after block comments full of stars and slashes still marks a browser module', () => {
  const appRoot = fixtureApp({
    'app/Live.tsx': `/* a */ /** b * c / d **/\n// e\n'use client';\n${ROOT_READ}`,
  });
  assert.deepEqual(findingsOf(appRoot), ['Live.tsx']);
});

test('a header of nested comment marks is read in linear time', () => {
  // CodeQL js/redos: the lazy comment body could run across `*/` into the next comment, so
  // `/*` then n times `*//*` took 2^n tries: n = 28 took about 8 s, n = 20,000 never ended.
  for (const n of [28, 20_000]) {
    const appRoot = fixtureApp({ 'app/Header.tsx': `/*${'*//*'.repeat(n)}\n${ROOT_READ}` });
    const start = performance.now();
    assert.deepEqual(findingsOf(appRoot), []);
    const elapsed = performance.now() - start;
    assert.ok(elapsed < 1000, `n = ${n}: ${Math.round(elapsed)} ms`);
  }
});

test('the walk follows @/ paths, import() and re-exports', () => {
  const appRoot = fixtureApp({
    'app/home/Live.tsx':
      "'use client';\nconst Lazy = dynamic(() => import('@/lib/lazy'));\nimport './styles.css';\n",
    'src/lib/lazy/index.ts': "export { Deep } from './deep.js';\n",
    'src/lib/lazy/deep.tsx': ROOT_READ,
    'src/lib/lazy/deep.test.tsx': ROOT_READ,
  });
  assert.deepEqual(findingsOf(appRoot), ['deep.tsx']);
});

test('an app that loads its words per page takes no surface and no namespace either', () => {
  const appRoot = fixtureApp({
    'app/global-error.tsx':
      "'use client';\nimport { words } from '@myclash/i18n/words/error-page';\n" +
      "import type { MessageTree } from '@myclash/i18n/messages/en/tv';\n",
    'app/a/A.tsx': "'use client';\nimport { messages } from '@myclash/i18n/public';\n",
    'app/b/B.tsx': "'use client';\nimport { tv } from '@myclash/i18n/messages/en/tv';\n",
  });
  const { findings } = i18nRootInClient(appRoot, { wordsPerPage: true });
  assert.deepEqual(findings.map((path) => path.split('/').pop()).sort(), ['A.tsx', 'B.tsx']);
  assert.deepEqual(findingsOf(appRoot), []);
});

test('an app that loads its words per page names no word file and no namespace, in any import', () => {
  const page = (line) => `'use client';\n${line}\n`;
  const refused = {
    'Import.tsx': "import { words } from '@myclash/i18n/words/fr/organizer.swiss';",
    'Dynamic.tsx': "const load = () => import('@myclash/i18n/words/fr/organizer.swiss');",
    'Backticks.tsx': 'const load = () => import(`@myclash/i18n/words/en/core`);',
    'OneLanguage.tsx': 'const load = (g) => import(`@myclash/i18n/words/fr/${g}`);',
    'ReExport.tsx': "export { words } from '@myclash/i18n/words/en/organizer.swiss';",
    'Namespace.tsx': "const load = () => import('@myclash/i18n/messages/en/organizer');",
    'NamespaceTemplate.tsx': 'const load = (l) => import(`@myclash/i18n/messages/${l}/organizer`);',
    'NamespaceReExport.tsx': "export * from '@myclash/i18n/messages/en/organizer';",
  };
  const allowed = {
    'app/global-error.tsx': page("import { words } from '@myclash/i18n/words/error-page';"),
    'src/i18n/load-words.ts': page('import(`@myclash/i18n/words/${locale}/${file}`);'),
  };
  const pages = Object.entries(refused).map(([name, line]) => [`app/${name}`, page(line)]);
  const appRoot = fixtureApp({ ...Object.fromEntries(pages), ...allowed });
  const { findings } = i18nRootInClient(appRoot, { wordsPerPage: true });
  assert.deepEqual(
    findings.map((path) => path.split('/').pop()).sort(),
    Object.keys(refused).sort(),
  );
});

test('the module that draws on the server names the surface in an import() alone', () => {
  const serverWords = 'src/i18n/pad-words.ts';
  const findings = (loader, other = '') =>
    i18nRootInClient(
      fixtureApp({
        'app/A.tsx': `'use client';\nimport '../src/i18n/pad-words';\n${other}\n`,
        [serverWords]: loader,
      }),
      { wordsPerPage: true, serverWords },
    ).findings.map((path) => path.split('/').pop());
  const lazy = "export const words = () => import('@myclash/i18n/staff');\n";
  assert.deepEqual(findings(lazy), []);
  assert.deepEqual(findings("import { messages } from '@myclash/i18n/staff';\n"), ['pad-words.ts']);
  assert.deepEqual(findings(lazy, "import { messages } from '@myclash/i18n/staff';"), ['A.tsx']);
  assert.deepEqual(findings(lazy, "const all = () => import('@myclash/i18n/staff');"), ['A.tsx']);
});

test('no browser module of the three apps imports the @myclash/i18n root', () => {
  const apps = ['web-admin', 'web-public', 'web-staff'];
  const found = {};
  for (const app of apps) {
    const { reached, findings } = i18nRootInClient(join(process.cwd(), 'apps', app), {
      wordsPerPage: app !== 'web-public',
      serverWords: app === 'web-staff' ? 'src/i18n/pad-words.ts' : undefined,
    });
    // Anti-vacuity: the walk reached the page every route of the app ships.
    assert.ok(
      reached.includes(`apps/${app}/app/global-error.tsx`),
      `${app}: global-error not reached`,
    );
    assert.ok(
      reached.includes(`apps/${app}/instrumentation-client.ts`),
      `${app}: instrumentation-client not reached`,
    );
    // The one reader of web-admin's word files is a browser module, and passes.
    if (app === 'web-admin') assert.ok(reached.includes(`apps/${app}/src/i18n/load-words.ts`));
    if (app === 'web-staff') assert.ok(reached.includes(`apps/${app}/src/i18n/pad-words.ts`));
    found[app] = findings;
  }
  assert.deepEqual(found, Object.fromEntries(apps.map((app) => [app, []])));
});
