/**
 * The budget of the pad looks at its words: they are in no manifest, so a build that lost them, or a
 * budget that forgot them, would pass. Runs under `pnpm test:scripts`.
 */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { budgets, checkPageLoadBudget } from '../check-bundle-budgets.mjs';

const words = (size) => JSON.stringify({ common: randomBytes(size).toString('base64url') });

function check(media, budgetBytes = 8192) {
  const root = mkdtempSync(join(tmpdir(), 'myclash-pad-words-'));
  const statics = join(root, '.next', 'static');
  const route = join(root, '.next', 'server', 'app', 'login');
  for (const dir of [join(statics, 'chunks'), join(statics, 'media'), route]) {
    mkdirSync(dir, { recursive: true });
  }
  writeFileSync(
    join(root, '.next', 'build-manifest.json'),
    JSON.stringify({ rootMainFiles: ['static/chunks/shell.js'] }),
  );
  writeFileSync(
    join(route, 'page_client-reference-manifest.js'),
    '{"entryJSFiles":{"[project]/apps/web-staff/app/layout":["static/chunks/layout.js"],' +
      '"[project]/apps/web-staff/app/global-error":["static/chunks/error.js"]}};',
  );
  for (const name of ['shell', 'layout', 'error']) {
    writeFileSync(join(statics, 'chunks', `${name}.js`), name);
  }
  for (const [name, body] of Object.entries(media)) {
    writeFileSync(join(statics, 'media', name), body);
  }
  return checkPageLoadBudget(
    { name: 'pad', type: 'page-load', root, app: 'web-staff', budgetBytes, padWords: true },
    { includeNext: true },
  );
}

const totalOf = ({ logs }) => Number(/pad: (\d+) bytes/.exec(logs[0])[1]);

test('a page load holds the words of the heavier language, and of one alone', () => {
  const light = check({ 'en.a-1.json': words(900), 'fr.b_2.json': words(100), 'x.woff2': 'font' });
  assert.equal(light.failures, undefined);
  const heavy = check({ 'en.a-1.json': words(900), 'fr.b_2.json': words(2000) });
  const added = totalOf(heavy) - totalOf(light);
  assert.ok(added > 1000 && added < 1700, `the figure moved ${added}`);
});

test('the words alone can put a page load above its ceiling', () => {
  const { failures } = check({ 'en.a.json': words(100), 'fr.b.json': words(3000) }, 2048);
  assert.match(failures[0], /pad is \d+ bytes gzip, above 2048/);
});

test('a language with no file, or with two, fails: never weighs 0', () => {
  assert.match(check({ 'en.a.json': words(9) }).failures[0], /0 files of the words in "fr"/);
  const twice = { 'en.a.json': words(9), 'en.b.json': words(9), 'fr.c.json': words(9) };
  assert.match(check(twice).failures[0], /2 files of the words in "en"/);
});

test('the pad is weighed with them', () => {
  assert.equal(budgets.find(({ app }) => app === 'web-staff').padWords, true);
});
