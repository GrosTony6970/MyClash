'use client';

import { useI18n } from '@myclash/next-i18n/client';
import * as Sentry from '@sentry/nextjs';
import { useParams, usePathname } from 'next/navigation';
import { useEffect } from 'react';
import { errorHome } from '@/lib/error-home';
import { BackLink } from './BackLink';

export interface RouteErrorProps {
  error: Error & { digest?: string };
  /** Asks the server for the page again, then draws it. `reset` alone drew the same failed answer. */
  retry: () => void;
}

/**
 * The card a page of the public site shows when it failed: the ONE body of the
 * four error pages (the Event's pages, a bout's page, the personal space, and
 * every other page). Without a segment error page an uncaught server error is the default
 * Next crash screen; with one, the failure stays inside the page's shell.
 *
 * It offers the retry AND a way home: when the second try fails too, "Try
 * again" alone was a dead end (quick win F14).
 */
export function RouteErrorCard({ error, retry }: RouteErrorProps) {
  const { t } = useI18n();
  const { eventSlug } = useParams<{ eventSlug?: string }>();
  const path = usePathname();
  const home = errorHome(eventSlug, path);

  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);

  return (
    <main id="main-content" tabIndex={-1} className="mx-auto max-w-lg px-4 py-12 text-center">
      {/* In a box of its own: `role="alert"` on the main area would take its landmark away. */}
      <div role="alert">
        <h1 className="text-lg font-semibold text-foreground">{t('common.error')}</h1>
        <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={retry}
            className="rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-accent-foreground hover:bg-accent-hover"
          >
            {t('offline.tryAgain')}
          </button>
          <BackLink href={home.href} label={t(home.labelKey)} />
        </div>
      </div>
    </main>
  );
}
