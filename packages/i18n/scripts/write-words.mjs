/**
 * The last step of this package's build: the words of the organiser site, one file per group and
 * locale, in `dist/words/` (ruling 1085). A page of web-admin loads `core` and the groups its route
 * names in `src/surfaces/admin-routes.ts`, in one language.
 *
 * It writes only the groups the map names. The other groups belong to the pad, the public site or
 * the API.
 *
 * And the words of the pad, whole, one JSON file per language, in `dist/pad-words/`
 * (`apps/web-staff/src/i18n/pad-words.ts`).
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

/**
 * What `app/global-error.tsx` says, in English. It stands where the whole site did, so it can wait
 * for no file: these two words are in its own chunk.
 */
const ERROR_PAGE_KEYS = ['common.error', 'offline.tryAgain'];

/** What the pad writes on an entry it undoes, in both languages (`apps/web-staff/src/lib/void-entry.ts`). */
const CLEAR_LAST_REASON = ['scoring', 'corrections', 'clearLastReason'];

function leaves(tree, path = []) {
  return Object.entries(tree).flatMap(([key, child]) =>
    typeof child === 'string' ? [[[...path, key], child]] : leaves(child, [...path, key]),
  );
}

function plant(tree, path, text) {
  let branch = tree;
  for (const part of path.slice(0, -1)) branch = branch[part] ??= {};
  branch[path.at(-1)] = text;
}

/**
 * The files of one locale, by name. `lists` maps a file to the groups it holds. A group with no
 * word is an error: the map names a group the dictionary lost.
 */
export function wordFiles(messages, lists, wordGroupOf) {
  const fileOf = new Map(
    Object.entries(lists).flatMap(([file, groups]) => groups.map((group) => [group, file])),
  );
  const files = new Map();
  const found = new Set();
  for (const [path, text] of leaves(messages)) {
    const group = wordGroupOf(path.join('.'));
    const file = fileOf.get(group);
    if (!file) continue;
    found.add(group);
    if (!files.has(file)) files.set(file, {});
    plant(files.get(file), path, text);
  }
  const empty = [...fileOf.keys()].filter((group) => !found.has(group));
  if (empty.length > 0) {
    throw new Error(
      `surfaces/admin-routes.ts names ${empty.join(', ')}, and the dictionary has no such group. ` +
        'Run: pnpm i18n:routes',
    );
  }
  return files;
}

/** Which file holds which groups: `core` holds all of its own, every other group is one file. */
export function fileLists(core, routes) {
  const split = (list) => list.split(' ').filter(Boolean);
  const paged = new Set(Object.values(routes).flatMap(split));
  return { core: split(core), ...Object.fromEntries([...paged].map((group) => [group, [group]])) };
}

/**
 * CommonJS, like the rest of `dist`. `id` survives minification: the bundle budget finds the chunk
 * of a group by it (`scripts/lib/admin-words-budget.mjs`), because no manifest of Next names it.
 */
function moduleOf(words, id) {
  const mark = id ? `exports.id = ${JSON.stringify(id)};\n` : '';
  return (
    '"use strict";\nObject.defineProperty(exports, "__esModule", { value: true });\n' +
    `${mark}exports.words = ${JSON.stringify(words)};\n`
  );
}

const TYPES = `import type { MessageTree } from '../message-tree.js';
export declare const words: MessageTree;
`;

function writeAll(dist) {
  const require = createRequire(import.meta.url);
  const { messages } = require(join(dist, 'index.js'));
  const { wordGroupOf } = require(join(dist, 'word-groups.js'));
  const routes = require(join(dist, 'surfaces', 'admin-routes.js'));
  const lists = fileLists(routes.ADMIN_CORE_WORDS, routes.ADMIN_ROUTE_WORDS);
  const out = join(dist, 'words');
  rmSync(out, { recursive: true, force: true });
  for (const [locale, tree] of Object.entries(messages)) {
    mkdirSync(join(out, locale), { recursive: true });
    for (const [file, words] of wordFiles(tree, lists, wordGroupOf)) {
      writeFileSync(join(out, locale, `${file}.js`), moduleOf(words, `words:${locale}:${file}`));
    }
  }
  const errorPage = {};
  for (const [path, text] of leaves(messages.en)) {
    if (ERROR_PAGE_KEYS.includes(path.join('.'))) plant(errorPage, path, text);
  }
  writeFileSync(join(out, 'error-page.js'), moduleOf(errorPage));
  const clearLast = Object.entries(messages).map(([locale, tree]) => [
    locale,
    CLEAR_LAST_REASON.reduce((branch, part) => branch[part], tree),
  ]);
  writeFileSync(join(out, 'clear-last-reason.js'), moduleOf(Object.fromEntries(clearLast)));
  writeFileSync(join(out, 'word-file.d.ts'), TYPES);
  writePadWords(dist, require(join(dist, 'surfaces', 'staff.js')).messages);
}

function writePadWords(dist, messages) {
  const out = join(dist, 'pad-words');
  mkdirSync(out, { recursive: true });
  for (const [locale, words] of Object.entries(messages)) {
    writeFileSync(join(out, `${locale}.json`), JSON.stringify(words));
  }
}

if (process.argv[1]?.endsWith('write-words.mjs')) writeAll(join(import.meta.dirname, '..', 'dist'));
