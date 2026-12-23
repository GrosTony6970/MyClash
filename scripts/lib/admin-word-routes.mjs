/**
 * Which groups of words each page of web-admin needs (ruling 1085).
 *
 * An organiser page loads the words of its own screens, in one language, and not the whole
 * dictionary. The map of page to groups is read from the source: every `page.tsx`, with the
 * layouts and the error and loading files around it, and every module they import. A group that
 * the root layout reaches is `core`: every page loads it. `pnpm i18n:routes` writes the map to
 * `packages/i18n/src/surfaces/admin-routes.ts`, and `admin-word-routes.test.mjs` turns red when the
 * file is not what this walk gives.
 *
 * What counts as naming a word, read from the syntax tree and never with a regex (a comment that
 * names a key is not a reader):
 *  - a string that is a key: its group;
 *  - a string that is an inner path (`ns="admin.aiSettings"`, completed further down), or the start
 *    of a template (`organizer.events.statuses.${status}`): the group of every key under it.
 * A key that reaches a page as stored or server data is in no source file, so this walk cannot see
 * it. The net under the map is `apps/web-admin/src/i18n/loaded-words.ts`.
 *
 * A workspace package counts whole, with the packages it imports: `packages/ui` is one CommonJS
 * barrel, so an app that imports one component runs them all.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';

import ts from 'typescript';

import { wordGroupOf } from '../../packages/i18n/src/word-groups.ts';
import { resolveLocal, valueImportsOf } from './i18n-root-in-client.mjs';
import { toRepoPath, walkRepoFiles } from './repo-scan.mjs';

/** The dictionary itself: it holds every key, and reads none. */
const DICTIONARY = '@myclash/i18n';

/**
 * `packages/ui` calls two functions of feature-flags. The labels of the flags, 2.9 KB of words, are
 * read by the flags page alone, which imports the package itself.
 */
const NO_WORDS_READ = new Set(['@myclash/ui -> @myclash/feature-flags']);

/** Next's files that surround a page, at each level from the page up to `app/`. */
const AROUND_A_PAGE = ['layout', 'template', 'error', 'loading', 'not-found'];

const TEMPLATE_HEAD = /^[a-zA-Z]\w*\.[\w.]*$/;
const isSource = (file) => !/\.(test|spec)\.tsx?$|\.d\.ts$/.test(file);
const posix = (path) => path.replaceAll('\\', '/');

/** From every key of the dictionary: the groups that a string or a template head names. */
function groupLookup(keys) {
  const known = new Set(keys);
  const inner = new Set(
    keys.flatMap((key) => {
      const parts = key.split('.');
      return parts.slice(2).map((_, i) => parts.slice(0, i + 2).join('.'));
    }),
  );
  const memo = new Map();
  const under = (prefix) => {
    if (!memo.has(prefix)) {
      memo.set(prefix, new Set(keys.filter((key) => key.startsWith(prefix)).map(wordGroupOf)));
    }
    return memo.get(prefix);
  };
  return {
    ofString(text) {
      if (known.has(text)) return new Set([wordGroupOf(text)]);
      if (inner.has(text)) return under(`${text}.`);
      return text.endsWith('.') && TEMPLATE_HEAD.test(text) ? under(text) : new Set();
    },
    ofTemplateHead: (text) => (TEMPLATE_HEAD.test(text) ? under(text) : new Set()),
  };
}

function groupsNamedIn(source, fileName, lookup) {
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, false);
  const groups = new Set();
  const visit = (node) => {
    let named = [];
    if (ts.isStringLiteralLike(node)) named = lookup.ofString(node.text);
    else if (ts.isTemplateExpression(node)) named = lookup.ofTemplateHead(node.head.text);
    for (const group of named) groups.add(group);
    ts.forEachChild(node, visit);
  };
  visit(file);
  return groups;
}

/** `@myclash/ui/toast` → `@myclash/ui`; null for a specifier outside the workspace. */
const packageOf = (specifier) => /^@myclash\/[\w-]+/.exec(specifier)?.[0] ?? null;

/** The sources of a node: all of a package's, or the one module. */
function sourcesOf(id, packagesRoot) {
  if (!id.startsWith('@')) return [id];
  const root = join(packagesRoot, id.slice('@myclash/'.length), 'src');
  return walkRepoFiles(root, { extensions: ['.ts', '.tsx'] }).filter(isSource);
}

/** The groups these files name, each with the first file that names it, and what they import. */
function readNode(files, lookup, nextOf) {
  const node = { groups: new Map(), next: new Set() };
  for (const file of files) {
    const source = readFileSync(file, 'utf8');
    for (const group of groupsNamedIn(source, file, lookup)) {
      if (!node.groups.has(group)) node.groups.set(group, file);
    }
    const imported = valueImportsOf(source, file).map((specifier) => nextOf(file, specifier));
    for (const next of imported.filter(Boolean)) node.next.add(next);
  }
  return node;
}

/** Reads the graph: a node is an app module (its path) or a whole workspace package (its name). */
function graphReader({ appRoot, packagesRoot, keys }) {
  const lookup = groupLookup(keys);
  const nodes = new Map();

  const nextOf = (id, file, specifier) => {
    const name = packageOf(specifier);
    if (name === DICTIONARY || name === id || NO_WORDS_READ.has(`${id} -> ${name}`)) return null;
    // A package counts whole, so its relative imports lead nowhere new.
    return name ?? (id.startsWith('@') ? null : resolveLocal(appRoot, file, specifier));
  };

  return function read(id) {
    if (!nodes.has(id)) {
      const next = (file, specifier) => nextOf(id, file, specifier);
      nodes.set(id, readNode(sourcesOf(id, packagesRoot), lookup, next));
    }
    return nodes.get(id);
  };
}

/** Every group the entries reach, each with the first file that names it. */
function reach(read, entries) {
  const seen = new Set(entries);
  const queue = [...entries];
  const groups = new Map();
  while (queue.length > 0) {
    const { groups: named, next } = read(queue.shift());
    for (const [group, file] of named) if (!groups.has(group)) groups.set(group, file);
    for (const id of next) {
      if (seen.has(id)) continue;
      seen.add(id);
      queue.push(id);
    }
  }
  return groups;
}

/** `/org/[slug]/events`, from the folder of its `page.tsx`. */
function routeOf(appDir, folder) {
  const route = `/${posix(relative(appDir, folder))}`;
  // None exists today. `src/i18n/route-words.ts` reads plain folders and `[param]` only.
  if (/\/(?:\(|@|\[\[?\.\.\.)/.test(route)) {
    throw new Error(`${route}: teach route-words.ts and admin-word-routes.mjs this kind of folder`);
  }
  return route;
}

function filesAround(appDir, folder) {
  const files = [];
  for (let dir = folder; dir !== appDir; dir = dirname(dir)) {
    files.push(...AROUND_A_PAGE.map((name) => join(dir, `${name}.tsx`)));
  }
  return files.filter((file) => existsSync(file));
}

/**
 * The map: `core` and, per route, the groups that are not in `core`. Each group carries the file
 * that asked for it, for the words of a red test.
 */
export function adminWordRoutes({ appRoot, packagesRoot, keys }) {
  const appDir = join(appRoot, 'app');
  const read = graphReader({ appRoot, packagesRoot, keys });
  const pages = walkRepoFiles(appDir, { extensions: ['.tsx'] }).filter((file) =>
    /[\\/]page\.tsx$/.test(file),
  );
  const root = [...AROUND_A_PAGE, 'global-error'].map((name) => join(appDir, `${name}.tsx`));
  const core = reach(
    read,
    root.filter((file) => existsSync(file)),
  );
  const routes = new Map();
  for (const page of pages) {
    const folder = dirname(page);
    const groups = reach(read, [page, ...filesAround(appDir, folder)]);
    for (const group of core.keys()) groups.delete(group);
    routes.set(routeOf(appDir, folder), groups);
  }
  return { core, routes };
}

/** What to do about a stale map, at the end of every message. */
const RUN = 'Run: pnpm i18n:routes, then build packages/i18n';

function listProblems(where, fresh, written) {
  const now = [...fresh].filter(([group]) => !written.includes(group));
  const gone = written.filter((group) => !fresh.has(group));
  return [
    ...now.map(
      ([group, file]) => `${where}: ${group} is missing. ${toRepoPath(file)} names it. ${RUN}`,
    ),
    ...gone.map((group) => `${where}: no file names ${group} any more. ${RUN}`),
  ];
}

/**
 * Where the written map (`ADMIN_CORE_WORDS`, `ADMIN_ROUTE_WORDS`) differs from a fresh one, in
 * sentences that name the route, the group, the file that asks for it and the command to run.
 */
export function staleMapProblems({ core, routes }, writtenCore, writtenRoutes) {
  const every = 'every page of web-admin (core: keep it small, each group weighs on each page)';
  const problems = listProblems(every, core, groupsIn(writtenCore));
  for (const [route, groups] of routes) {
    const written = writtenRoutes[route];
    if (written === undefined) problems.push(`${route}: the page is not in the map. ${RUN}`);
    else problems.push(...listProblems(route, groups, groupsIn(written)));
  }
  const gone = Object.keys(writtenRoutes).filter((route) => !routes.has(route));
  return [...problems, ...gone.map((route) => `${route}: the page is gone. ${RUN}`)];
}

/** `'a.b c.d'` → `['a.b', 'c.d']`: how the generated file writes a list of groups. */
export const groupsIn = (list) => list.split(' ').filter(Boolean);

/** Every leaf key of a message tree, as a dotted path. */
export function leafKeys(tree, prefix = '') {
  return Object.entries(tree).flatMap(([key, child]) =>
    typeof child === 'string' ? [`${prefix}${key}`] : leafKeys(child, `${prefix}${key}.`),
  );
}
