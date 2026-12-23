import * as Sentry from '@sentry/nextjs';
import { createTranslator, type Locale, type MessageTree } from '@myclash/i18n/runtime';
import { wordGroupOf } from '@myclash/i18n/word-groups';
import type { Translator } from '@myclash/next-i18n/client';
import { loadWords } from './load-words';
import { groupsOfRoute, isPageGroup, routeOf } from './route-words';

/**
 * The words this tab has loaded: `core`, and the groups of the pages it opened, in one language
 * until the reader switches (ruling 1085). The server keeps one copy for all its readers: the trees
 * are apart by language and hold words alone, nothing of a reader.
 *
 * ── A word that is not loaded ───────────────────────────────────────────────
 * The map of page to groups is read from the source (`scripts/lib/admin-word-routes.mjs`), and a
 * test holds it. A key it cannot see (one that comes from stored data) can still ask for a group this
 * page did not load. Then the reader sees `…`, the group is loaded, and the page draws again with the
 * word. It is reported once per key, because the map is what must be put right.
 *
 * On a first load the server may hold that group already, for another page. Its HTML then has the
 * word where the browser has `…`, and React draws the page again in the browser (error 418).
 *
 * ── A file that is refused ──────────────────────────────────────────────────
 * The page cannot be drawn, so the whole site gives way to `app/global-error.tsx`. A refused page
 * chunk stops lower, inside the shell; words have no lower place to stop, because the shell reads
 * them too. The refused promise is kept: React asks again at each try, and a promise thrown away
 * asked the server without end. "Try again" reloads the page, which starts this module afresh.
 * On the server a refused file stays refused until a restart. The files are in the image with the
 * code, so this is accepted.
 */
type Branch = { [key: string]: string | Branch };

/** What the provider reads. A new object when a word came late, so that `t` has a new identity. */
export type WordsInLocale = { readonly t: Translator; readonly refused: Error | null };

const trees: Record<Locale, Branch> = { en: {}, fr: {} };
const loaded: Record<Locale, Set<string>> = { en: new Set(), fr: new Set() };
const files = new Map<string, Promise<void>>();
const pages = new Map<string, Promise<unknown>>();
const late = new Set<string>();
const reported = new Set<string>();
const listeners = new Set<() => void>();
const current: Record<Locale, WordsInLocale> = {
  en: { t: translatorOf('en'), refused: null },
  fr: { t: translatorOf('fr'), refused: null },
};

/** The page being drawn, for the report. On the server, two readers at once can swap it. */
let route: string | null = null;

function merge(into: Branch, tree: MessageTree): void {
  for (const [key, child] of Object.entries(tree)) {
    if (typeof child === 'string') into[key] = child;
    else merge((into[key] ??= {}) as Branch, child);
  }
}

function fileOnce(locale: Locale, file: string): Promise<void> {
  const id = `${locale} ${file}`;
  const asked = files.get(id);
  if (asked) return asked;
  const promise = loadWords(locale, file).then((tree) => {
    merge(trees[locale], tree);
    loaded[locale].add(file);
  });
  files.set(id, promise);
  return promise;
}

/** The words of the page at this address. One promise per language and route: `use()` waits on it. */
export function pageWords(locale: Locale, path: string): Promise<unknown> {
  route = routeOf(path);
  const id = `${locale} ${route}`;
  const asked = pages.get(id);
  if (asked) return asked;
  const promise = Promise.all(
    ['core', ...groupsOfRoute(route)].map((file) => fileOnce(locale, file)),
  );
  pages.set(id, promise);
  return promise;
}

export const wordsIn = (locale: Locale): WordsInLocale => current[locale];

/** Calls back when a late word is there, or is refused. Returns the function that stops it. */
export function onLateWords(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function translatorOf(locale: Locale): Translator {
  const read = createTranslator(trees[locale]);
  return (key, values) => {
    const group = wordGroupOf(key);
    if (!isPageGroup(group) || loaded[locale].has(group)) return read(key, values);
    report(key);
    loadLate(locale, group);
    return '…';
  };
}

function loadLate(locale: Locale, group: string): void {
  const id = `${locale} ${group}`;
  if (late.has(id)) return;
  late.add(id);
  const drawAgain = (refused: Error | null) => {
    current[locale] = { t: translatorOf(locale), refused };
    for (const listener of listeners) listener();
  };
  fileOnce(locale, group).then(
    () => drawAgain(current[locale].refused),
    (error: Error) => drawAgain(error),
  );
}

/** The route is its pattern, never the address: an address holds the names of clubs and Events. */
function report(key: string): void {
  if (reported.has(key)) return;
  reported.add(key);
  const message = `Late word: ${key}, on ${route ?? 'no known page'}. The word map does not have it.`;
  console.error(message);
  Sentry.captureMessage(message, 'error');
}
