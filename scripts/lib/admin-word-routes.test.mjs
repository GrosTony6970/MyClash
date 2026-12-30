/**
 * The map of web-admin's pages to their groups of words (ruling 1085): the committed map is what the
 * source gives today, no group is lost, and the files the build writes hold the whole dictionary of
 * the organiser site. Runs under `pnpm test:scripts`, and alone from `gates-select.sh`.
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { fileLists, wordFiles } from '../../packages/i18n/scripts/write-words.mjs';
import { messages } from '../../packages/i18n/src/index.ts';
import {
  ADMIN_CORE_WORDS,
  ADMIN_ROUTE_WORDS,
} from '../../packages/i18n/src/surfaces/admin-routes.ts';
import { wordGroupOf } from '../../packages/i18n/src/word-groups.ts';
import { adminWordRoutes, groupsIn, leafKeys, staleMapProblems } from './admin-word-routes.mjs';

const KEYS = leafKeys(messages.en);

/** Namespaces no page of web-admin reads: the other apps' words, and the API's. */
const OTHER_NAMESPACES = [
  'chatNotes',
  'notices',
  'pad',
  'publicApp',
  'queryAnswers',
  'recap',
  'replay',
];

/** Groups of shared namespaces that no page of web-admin reads: the pad's and the public site's. */
const OTHER_GROUPS = [
  'legal.settings',
  'scoring',
  'scoring.access',
  'scoring.banner',
  'scoring.call',
  'scoring.corrections',
  'scoring.decision',
  'scoring.desk',
  'scoring.drill',
  'scoring.endGuard',
  'scoring.forfeits',
  'scoring.gear',
  'scoring.level',
  'scoring.login',
  'scoring.match',
  'scoring.photos',
  'scoring.quarantine',
  'scoring.result',
  'scoring.resumeGuard',
  'scoring.scan',
  'scoring.scoreCorrection',
  'scoring.theme',
];
const isOther = (group) =>
  OTHER_NAMESPACES.includes(group.split('.')[0]) || OTHER_GROUPS.includes(group);

const mapped = new Set(
  [ADMIN_CORE_WORDS, ...Object.values(ADMIN_ROUTE_WORDS)].flatMap((list) => groupsIn(list)),
);

test('the committed map is what the source of web-admin gives', () => {
  const fresh = adminWordRoutes({
    appRoot: join(process.cwd(), 'apps', 'web-admin'),
    packagesRoot: join(process.cwd(), 'packages'),
    keys: KEYS,
  });
  assert.ok(fresh.routes.size > 100, `the walk found ${fresh.routes.size} pages`);
  const problems = staleMapProblems(fresh, ADMIN_CORE_WORDS, ADMIN_ROUTE_WORDS);
  assert.deepEqual(problems, [], problems.join('\n'));
});

test('every group of the dictionary is on a page, or in the list of the other apps', () => {
  const groups = new Set(KEYS.map(wordGroupOf));
  const lost = [...groups].filter((group) => !mapped.has(group) && !isOther(group));
  assert.deepEqual(
    lost,
    [],
    `the map gives ${lost.join(', ')} to no page of web-admin. Run: pnpm i18n:routes. Still red? ` +
      'Delete the words, or, when another app reads them, add the group to OTHER_GROUPS here.',
  );
  const wrong = [
    ...OTHER_GROUPS.filter((group) => !groups.has(group)),
    ...[...mapped].filter(isOther),
  ];
  assert.deepEqual(
    wrong,
    [],
    `${wrong.join(', ')}: a page names it, or it is gone. Take it out of the list.`,
  );
});

test('the word files hold every key of the organiser site once, in each language', () => {
  const lists = fileLists(ADMIN_CORE_WORDS, ADMIN_ROUTE_WORDS);
  const expected = KEYS.filter((key) => !isOther(wordGroupOf(key))).sort();
  const textOf = (tree, key) => key.split('.').reduce((branch, part) => branch[part], tree);
  for (const [locale, dictionary] of Object.entries(messages)) {
    const files = [...wordFiles(dictionary, lists, wordGroupOf).values()];
    assert.deepEqual(files.flatMap((file) => leafKeys(file)).sort(), expected, locale);
    for (const file of files) {
      for (const key of leafKeys(file)) assert.equal(textOf(file, key), textOf(dictionary, key));
    }
  }
});

test('a map that names a group the dictionary lost stops the build', () => {
  assert.throws(
    () =>
      wordFiles({ common: { error: 'No.' } }, fileLists('common', { '/': 'gone.x' }), wordGroupOf),
    /names gone\.x, .* Run: pnpm i18n:routes/,
  );
});

test('a key goes to the group of its second level', () => {
  assert.equal(wordGroupOf('organizer.swiss.page.title'), 'organizer.swiss');
  assert.equal(wordGroupOf('common.error'), 'common');
  assert.equal(wordGroupOf('organizer.teams.title'), 'organizer.teams');
  assert.equal(wordGroupOf('organizer.teams.composition.tooFew'), 'organizer.teams.composition');
});

// ── The walk, on a small app ─────────────────────────────────────────────────

const FIXTURE_KEYS = [
  'common.error',
  'admin.shell.title',
  'admin.aiSettings.keys.title',
  'organizer.events.statuses.draft',
  'organizer.swiss.title',
  'organizer.teams.title',
  'organizer.teams.composition.tooFew',
];

function fixtureMap(files) {
  const root = mkdtempSync(join(tmpdir(), 'myclash-word-routes-'));
  const app = { 'app/layout.tsx': "t('common.error');", ...files };
  for (const [path, body] of Object.entries(app)) {
    const absolute = join(root, ...path.split('/'));
    mkdirSync(join(absolute, '..'), { recursive: true });
    writeFileSync(absolute, body);
  }
  return adminWordRoutes({
    appRoot: root,
    packagesRoot: join(root, 'packages'),
    keys: FIXTURE_KEYS,
  });
}

const groupsOf = (map, route) => [...map.routes.get(route).keys()].sort();

test('a page has its own words and those of the layouts and error pages around it', () => {
  const map = fixtureMap({
    'app/org/[slug]/layout.tsx': "t('admin.shell.title');",
    'app/org/[slug]/error.tsx': "t('organizer.teams.title');",
    'app/org/[slug]/swiss/page.tsx': "t('organizer.swiss.title');",
    'app/org/[slug]/swiss/page.test.tsx': "t('organizer.events.statuses.draft');",
  });
  assert.deepEqual([...map.core.keys()], ['common']);
  assert.deepEqual(groupsOf(map, '/org/[slug]/swiss'), [
    'admin.shell',
    'organizer.swiss',
    'organizer.teams',
  ]);
});

test('a group of the root layout is not repeated on a page', () => {
  const map = fixtureMap({ 'app/page.tsx': "t('common.error');" });
  assert.deepEqual(groupsOf(map, '/'), []);
});

test('a path given as a prop, a template and a string cut before its end count what is under', () => {
  const map = fixtureMap({
    'app/a/page.tsx': '<AiKeys ns="admin.aiSettings" />;',
    'app/b/page.tsx': 't(`organizer.events.statuses.${status}`);',
    'app/c/page.tsx': "t('organizer.teams.' + leaf);",
  });
  assert.deepEqual(groupsOf(map, '/a'), ['admin.aiSettings']);
  assert.deepEqual(groupsOf(map, '/b'), ['organizer.events']);
  assert.deepEqual(groupsOf(map, '/c'), ['organizer.teams', 'organizer.teams.composition']);
});

test('a comment that names a key is not a reader', () => {
  const map = fixtureMap({
    'app/page.tsx': "// t('organizer.swiss.title')\n/** `admin.shell.title` */\nconst a = 1;",
  });
  assert.deepEqual(groupsOf(map, '/'), []);
});

test('the walk follows import(), and leaves a type-only import', () => {
  const map = fixtureMap({
    'app/page.tsx': "import type { A } from '@/a';\nconst B = lazy(() => import('../src/b'));",
    'src/a.ts': "t('admin.shell.title');",
    'src/b/index.tsx': "t('organizer.swiss.title');",
  });
  assert.deepEqual(groupsOf(map, '/'), ['organizer.swiss']);
});

test('a workspace package counts whole, with the packages it imports', () => {
  const map = fixtureMap({
    'app/page.tsx': "import { Button } from '@myclash/ui/button';",
    'packages/ui/src/button.tsx': "import { flagOn } from '@myclash/feature-flags';",
    'packages/ui/src/swiss.tsx': "import { s } from '@myclash/types';\nt('organizer.swiss.title');",
    'packages/types/src/index.ts': "export const s = 'organizer.teams.composition.tooFew';",
    'packages/feature-flags/src/index.ts': "export const label = 'admin.shell.title';",
  });
  // The flags' labels: `packages/ui` reads two functions of that package, and no word.
  assert.deepEqual(groupsOf(map, '/'), ['organizer.swiss', 'organizer.teams.composition']);
});

test('a folder the browser cannot match is refused', () => {
  assert.throws(() => fixtureMap({ 'app/docs/[...path]/page.tsx': '' }), /\/docs\/\[\.\.\.path\]/);
});

test('a stale map is told by route, group, file and command', () => {
  const fresh = fixtureMap({
    'app/a/page.tsx': "t('organizer.swiss.title');",
    'app/new/page.tsx': '',
  });
  const problems = staleMapProblems(fresh, '', { '/a': 'admin.shell', '/old': '' });
  const expected = [
    /^every page of web-admin .*: common is missing\. .*app\/layout\.tsx names it\./,
    /^\/a: organizer\.swiss is missing\. .*app\/a\/page\.tsx names it\./,
    /^\/a: no file names admin\.shell any more\./,
    /^\/new: the page is not in the map\./,
    /^\/old: the page is gone\./,
  ];
  assert.equal(problems.length, expected.length, problems.join('\n'));
  for (const pattern of expected) {
    const line = problems.find((problem) => pattern.test(problem));
    assert.ok(line, `no line matches ${pattern}\n${problems.join('\n')}`);
    assert.match(line, /Run: pnpm i18n:routes, then build packages\/i18n$/);
  }
});
