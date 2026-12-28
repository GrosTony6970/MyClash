import type { Locale, MessageTree } from '@myclash/i18n/runtime';
import { heldTo } from '../lib/time-limit';

/**
 * The words of the pad, one file per language (`packages/i18n/scripts/write-words.mjs`). A page loads
 * the file of its own language, not both: they were a chunk of 33 KB on every page.
 *
 * ── Hard rule 3 ─────────────────────────────────────────────────────────────
 * Every page NAMES both files (`I18nProvider`), and the service worker keeps at install every static
 * file a shell names (`staticFilesOf`, `public/sw.js`): the tablet holds the two languages, and again
 * at each deploy. A FIRST install takes what it got, so a wifi that dropped in it can leave one out: a
 * page that is up asks for both once more (`keepBothFiles`). The build puts the hash of its words in a
 * file's name, so a kept page and its words are always of one build.
 *
 * They are files of data and not an `import()`: no HTML names the file of an `import()`, and the
 * worker would not have it.
 */
export const PAD_WORD_FILES: Record<Locale, string> = {
  en: new URL('../../../../packages/i18n/dist/pad-words/en.json', import.meta.url).pathname,
  fr: new URL('../../../../packages/i18n/dist/pad-words/fr.json', import.meta.url).pathname,
};

type PadWords = Readonly<Record<Locale, MessageTree>>;

/** Between two tries. */
const TRY_AGAIN_MS = 2_000;

/** A wifi can swallow a request and never answer it. Long: 18 KB on a hall's wifi must fit in it. */
const FILE_LIMIT_MS = 15_000;

/** The file's words, or null: refused, no network, or no answer in time. */
async function fileOf(locale: Locale): Promise<MessageTree | null> {
  const ask = async (signal: AbortSignal) => {
    // raw-fetch-exempt: a static file of this app, not the API.
    const res = await fetch(PAD_WORD_FILES[locale], { signal });
    return res.ok ? ((await res.json()) as MessageTree) : null;
  };
  return heldTo(FILE_LIMIT_MS, ask, null).catch(() => null);
}

/**
 * The words of `locale`, asked for until they come. Meanwhile the page keeps what it shows: the server's
 * HTML at a first load, the language it was in, alive, at a change. Never the words of the other language
 * in their place: at a first load they would not match the server's HTML (React error 418).
 */
async function read(locale: Locale): Promise<PadWords> {
  // The server draws with the dictionary it holds; a browser never loads this one.
  if (typeof window === 'undefined') return (await import('@myclash/i18n/staff')).messages;
  for (;;) {
    const words = await fileOf(locale);
    if (words) return { en: words, fr: words };
    await new Promise((done) => setTimeout(done, TRY_AGAIN_MS));
  }
}

/**
 * Asks for both files once, through the service worker, which keeps what it hands over (`cacheFirst`):
 * one it holds costs no network. With no worker in charge yet, once it is. Returns what stops the wait.
 */
export function keepBothFiles(): () => void {
  const workers = navigator.serviceWorker as ServiceWorkerContainer | undefined;
  const ask = () => void Promise.all([fileOf('en'), fileOf('fr')]);
  if (workers?.controller) ask();
  else workers?.addEventListener('controllerchange', ask, { once: true });
  return () => workers?.removeEventListener('controllerchange', ask);
}

const asked = new Map<Locale, Promise<PadWords>>();

/** One promise per language for as long as the page is open: `use()` waits on the same one. */
export function padWords(locale: Locale): Promise<PadWords> {
  const words = asked.get(locale) ?? read(locale);
  asked.set(locale, words);
  return words;
}
