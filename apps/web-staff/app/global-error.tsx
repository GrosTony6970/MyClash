'use client';

import * as Sentry from '@sentry/nextjs';
import { createTranslator } from '@myclash/i18n/runtime';
import { words } from '@myclash/i18n/words/error-page';
import { useEffect } from 'react';

// English on purpose: global-error replaces the ROOT LAYOUT, so I18nProvider is
// not above it and useI18n() would read the context default anyway. The
// hard-coded <html lang="en"> below says the same thing. The two words are in
// this page's own chunk, never the app's dictionary nor the package root: Next
// names this page's chunks in every page's HTML, and the dictionary would ride on
// every page again (scripts/lib/i18n-root-in-client.mjs).
const t = createTranslator(words);

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);

  return (
    <html lang="en">
      <body>
        <main role="alert">
          <h1>{t('common.error')}</h1>
          <button type="button" onClick={reset}>
            {t('offline.tryAgain')}
          </button>
        </main>
      </body>
    </html>
  );
}
