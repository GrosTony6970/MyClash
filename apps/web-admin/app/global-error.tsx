'use client';

import * as Sentry from '@sentry/nextjs';
import { createTranslator } from '@myclash/i18n/runtime';
import { words } from '@myclash/i18n/words/error-page';
import { useEffect } from 'react';

// English on purpose: global-error replaces the ROOT LAYOUT, so I18nProvider is
// not above it and useI18n() would read the context default anyway. The
// hard-coded <html lang="en"> below says the same thing. Its two words are a file
// of their own, in this page's chunk: the page shows when the files of words
// themselves are refused (src/i18n/loaded-words.ts), and Next names its chunks in
// every page's HTML, so a dictionary here would weigh on every page.
const t = createTranslator(words);

export default function GlobalError({ error }: { error: Error & { digest?: string } }) {
  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);

  return (
    <html lang="en">
      <body>
        <main role="alert">
          <h1>{t('common.error')}</h1>
          {/* The page is loaded again, not drawn again with Next's `reset`. After a deploy the
              files this tab asks for are gone, and only a new page names the new ones. */}
          <button type="button" onClick={() => window.location.reload()}>
            {t('offline.tryAgain')}
          </button>
        </main>
      </body>
    </html>
  );
}
