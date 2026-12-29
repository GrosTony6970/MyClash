import { isSupportedLocale, LOCALE_COOKIE, type Locale } from '@myclash/i18n/runtime';
import { startTransition, useEffect, useState } from 'react';

/** The language chosen on this tablet (`LanguageSwitcher`), or null when nobody chose. */
function chosenLocale(): Locale | null {
  const value = new RegExp(`(?:^|; )${LOCALE_COOKIE}=([^;]*)`).exec(document.cookie)?.[1];
  return isSupportedLocale(value) ? value : null;
}

/**
 * The language a page shows. The server draws it in the one the tablet chose, and that is the end of
 * it with a network. A page the worker kept is in the language of the day it was kept: Marie chooses
 * French with no network, and every page came back in English. So a page that is up asks the tablet,
 * and changes its words when the two differ (`pad-words.ts`: both files are kept).
 *
 * In a transition: the page stays as it is until the other words are there.
 */
export function useTabletLocale(page: Locale): Locale {
  // With the page's own language: an answer of the server in another one starts afresh.
  const [kept, setKept] = useState<{ page: Locale; chosen: Locale } | null>(null);
  const shown = kept?.page === page ? kept.chosen : page;
  // After every drawing, with no list: a change of language draws the page again.
  useEffect(() => {
    document.documentElement.lang = shown;
    const chosen = chosenLocale() ?? page;
    if (chosen !== shown) startTransition(() => setKept({ page, chosen }));
  });
  return shown;
}
