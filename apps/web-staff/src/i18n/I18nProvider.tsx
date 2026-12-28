'use client';

import { I18nProvider as SharedI18nProvider } from '@myclash/next-i18n/client';
import type { Locale } from '@myclash/i18n/runtime';
import { use, useEffect, type ReactNode } from 'react';
import { preload } from 'react-dom';
import { keepBothFiles, PAD_WORD_FILES, padWords } from './pad-words';
import { useTabletLocale } from './tablet-locale';

/**
 * Binds the shared provider to the pad's words: the file of one language, loaded with the page
 * (`pad-words.ts`). The page waits for it, under the server's HTML, which holds the words already.
 *
 * The words stay a file of the CLIENT's. Handed down from the server `layout.tsx`, they would ride in
 * the HTML of every page and in every navigation, where no cache keeps them.
 */
export function I18nProvider({ locale, children }: { locale: Locale; children: ReactNode }) {
  const shown = useTabletLocale(locale);
  // Beside the scripts, not after them.
  preload(PAD_WORD_FILES[shown], { as: 'fetch', crossOrigin: 'anonymous' });
  const messages = use(padWords(shown));
  useEffect(keepBothFiles, []);
  return (
    <>
      {/* Both files, whichever is used: the service worker keeps the files a page names. */}
      <meta name="pad-words" content={PAD_WORD_FILES.en} />
      <meta name="pad-words" content={PAD_WORD_FILES.fr} />
      <SharedI18nProvider locale={shown} messages={messages}>
        {children}
      </SharedI18nProvider>
    </>
  );
}
