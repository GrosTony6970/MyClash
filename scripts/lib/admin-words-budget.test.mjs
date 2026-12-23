/**
 * The budget of web-admin's words looks at the words (ruling 1085): on small builds, each way it could
 * pass without looking is a failure. Runs under `pnpm test:scripts`.
 */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { checkPageLoadBudget } from '../check-bundle-budgets.mjs';

const ROUTES = {
  '/': '',
  '/swiss': 'organizer.swiss',
  '/bracket': 'organizer.swiss organizer.pools',
};

/** Random bytes stand in for words: gzip cannot shrink them, so `size` is what the budget weighs. */
const wordChunk = (id, size = 100) =>
  `e.id="words:${id}",e.words="${randomBytes(size).toString('base64url')}"`;

/** One chunk per file of words, as Next's build cuts them. */
const allWords = () =>
  Object.fromEntries(
    ['en', 'fr'].flatMap((locale) =>
      ['core', 'organizer.swiss', 'organizer.pools'].map((file, i) => [
        `${locale}${i}.js`,
        wordChunk(`${locale}:${file}`),
      ]),
    ),
  );

function check(chunks, budget = {}) {
  const root = mkdtempSync(join(tmpdir(), 'myclash-words-budget-'));
  const chunksDir = join(root, '.next', 'static', 'chunks');
  const route = join(root, '.next', 'server', 'app', 'swiss');
  mkdirSync(chunksDir, { recursive: true });
  mkdirSync(route, { recursive: true });
  writeFileSync(
    join(root, '.next', 'build-manifest.json'),
    JSON.stringify({ rootMainFiles: ['static/chunks/shell.js'] }),
  );
  writeFileSync(
    join(route, 'page_client-reference-manifest.js'),
    '{"entryJSFiles":{"[project]/apps/web-admin/app/layout":["static/chunks/layout.js"],' +
      '"[project]/apps/web-admin/app/global-error":["static/chunks/error.js"]}};',
  );
  const files = { 'shell.js': 'shell', 'layout.js': 'layout', 'error.js': 'error', ...chunks };
  for (const [name, body] of Object.entries(files)) writeFileSync(join(chunksDir, name), body);
  const { coreBytes = 4096, routeBytes = 4096, budgetBytes = 8192 } = budget;
  return checkPageLoadBudget(
    {
      name: 'web-admin',
      type: 'page-load',
      root,
      app: 'web-admin',
      budgetBytes,
      words: { routes: () => ROUTES, coreBytes, routeBytes },
    },
    { includeNext: true },
  );
}

const totalOf = (result) => Number(/web-admin: (\d+) bytes/.exec(result.logs[0])[1]);

test('a page load holds the common words of the heavier language, once', () => {
  const light = check(allWords());
  assert.equal(light.failures, undefined);
  assert.match(light.logs[0], /and the words of every page/);
  const heavy = check({ ...allWords(), 'fr0.js': wordChunk('fr:core', 1100) });
  const added = totalOf(heavy) - totalOf(light);
  assert.ok(
    added > 900 && added < 1500,
    `1,000 bytes more of French, and the figure moved ${added}`,
  );
  assert.match(heavy.logs[1], /the words of every page \(fr\)/);
});

test('the heaviest page is named, in its language', () => {
  const { logs } = check({ ...allWords(), 'en2.js': wordChunk('en:organizer.pools', 900) });
  assert.match(logs[2], /own words, \/bracket \(en, 2 files\)/);
});

test('the median page is printed beside the heaviest one', () => {
  // '/' has no words of its own, '/swiss' one file, '/bracket' that file and a heavy one.
  const { logs } = check({ ...allWords(), 'en2.js': wordChunk('en:organizer.pools', 900) });
  const [, heaviest, median] = /are (\d+) bytes .*; the median page's are (\d+)\./.exec(logs[2]);
  assert.ok(Number(median) > 100 && Number(median) < 300, `the median is ${median}`);
  assert.ok(Number(heaviest) > 900, `the heaviest is ${heaviest}`);
});

test('common words above their ceiling fail, with the place to look', () => {
  const words = { ...allWords(), 'fr0.js': wordChunk('fr:core', 5000) };
  const { failures } = check(words);
  assert.equal(failures.length, 1, failures.join('\n'));
  assert.match(failures[0], /the words of every page are \d+ .* above 4096\. .*ADMIN_CORE_WORDS/);
});

test('a page whose words are above their ceiling fails, and is named', () => {
  const { failures } = check({
    ...allWords(),
    'en1.js': wordChunk('en:organizer.swiss', 5000),
  });
  assert.equal(failures.length, 1, failures.join('\n'));
  assert.match(failures[0], /the words of \/\w+ are \d+ .* above 4096/);
});

test('a page load above its ceiling fails when the words alone put it there', () => {
  const words = { ...allWords(), 'fr0.js': wordChunk('fr:core', 3000) };
  const { failures } = check(words, { budgetBytes: 2048 });
  assert.equal(failures.length, 1, failures.join('\n'));
  assert.match(failures[0], /web-admin is \d+ bytes gzip, above 2048/);
});

test('a build with no words fails, never weighs 0', () => {
  const { failures } = check({});
  assert.equal(failures.length, 1);
  assert.match(failures[0], /no chunk holds words:en:core, .*\(6 in all\)/);
});

test('one lost word file fails, by its name', () => {
  const words = allWords();
  delete words['fr1.js'];
  const { failures } = check(words);
  assert.equal(failures.length, 1);
  assert.match(failures[0], /no chunk holds words:fr:organizer\.swiss \(1 in all\)/);
});

test('words back in a chunk every page loads fail', () => {
  for (const name of ['shell.js', 'layout.js', 'error.js']) {
    const { failures } = check({ ...allWords(), [name]: wordChunk('en:organizer.swiss') });
    assert.equal(failures.length, 1, name);
    assert.match(failures[0], /words:en:organizer\.swiss sits in a chunk every page loads/);
  }
});
