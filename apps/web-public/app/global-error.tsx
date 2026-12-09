'use client';

import * as Sentry from '@sentry/nextjs';
import { createTranslator } from '@myclash/i18n/runtime';
import { messages } from '@myclash/i18n/public';
import { useEffect } from 'react';

// English on purpose: global-error replaces the ROOT LAYOUT, so I18nProvider is
// not above it and useI18n() would read the context default anyway. The
// hard-coded <html lang="en"> below says the same thing. The words come from
// this app's surface, never the package root: Next names this page's chunks in
// every page's HTML, and the root carries every app's dictionary in both
// languages (scripts/lib/i18n-root-in-client.mjs).
const t = createTranslator(messages.en);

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
