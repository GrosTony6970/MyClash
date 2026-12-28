// The words that a page loads by itself stay out of what every page loads (`absent`, check-bundle-budgets.mjs).
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { budgets, checkPageLoadBudget } from './check-bundle-budgets.mjs';

const CARD_WORDS = 'so that others could fight';

/** A build as Next writes it, with these words in the layout's chunk; the recap's own chunk holds the card's. */
function weigh(layoutWords) {
  const root = mkdtempSync(join(tmpdir(), 'myclash-bundle-'));
  const [route, chunks] = [join(root, '.next/server/app/recap'), join(root, '.next/static/chunks')];
  mkdirSync(route, { recursive: true });
  mkdirSync(chunks, { recursive: true });
  const entries = Object.entries({
    layout: 'layout',
    'global-error': 'error',
    'recap/page': 'recap',
  }).map(
    ([entry, chunk]) => `"[project]/apps/web-public/app/${entry}":["static/chunks/${chunk}.js"]`,
  );
  writeFileSync(
    join(route, 'page_client-reference-manifest.js'),
    `self.__RSC_MANIFEST=...{"entryJSFiles":{${entries.join(',')}}};`,
  );
  writeFileSync(
    join(root, '.next/build-manifest.json'),
    JSON.stringify({ rootMainFiles: ['static/chunks/shell.js'] }),
  );
  const texts = { shell: 'shell', layout: layoutWords, error: 'error', recap: CARD_WORDS };
  for (const [name, text] of Object.entries(texts)) writeFileSync(join(chunks, `${name}.js`), text);
  return checkPageLoadBudget(
    {
      name: 'app',
      type: 'page-load',
      root,
      app: 'web-public',
      budgetBytes: 1024,
      absent: [CARD_WORDS],
    },
    { includeNext: true },
  );
}

test("a sentence of one page's own words is fine in the chunk of that page", () => {
  assert.equal(weigh('Overview').failures, undefined);
});

test('the same sentence in what every page loads breaks the budget, under its weight or not', () => {
  const { failures } = weigh(`Overview,${CARD_WORDS}`);
  assert.equal(failures.length, 1);
  assert.match(failures[0], /layout\.js holds "so that others could fight"/);
});

test('the public app names a sentence of the recap and of the replay in each language, and each one exists', () => {
  const { absent } = budgets.find(({ app }) => app === 'web-public');
  const sentences = {
    'en/recap.ts': CARD_WORDS,
    'fr/recap.ts': 'pour que les autres combattent',
    'en/replay.ts': 'This round has no exchanges.',
    'fr/replay.ts': 'Cette manche ne compte aucun échange.',
  };
  assert.deepEqual(absent, Object.values(sentences));
  // Reworded in the dictionary alone, the check would look for nothing.
  for (const [file, sentence] of Object.entries(sentences)) {
    const path = join(process.cwd(), 'packages/i18n/src/messages', file);
    assert.ok(readFileSync(path, 'utf8').includes(`'${sentence}'`), file);
  }
});
