'use client';

import { usePathname } from 'next/navigation';
import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useI18n } from '@myclash/next-i18n/client';
import { getPublicApiUrl } from '@/lib/api-url';
import { finishSignOut } from '@/lib/phone-alerts';
import { owedSignOut } from './me/schedule-copy';

/** Where a mailed link lands, signed in: that login is a new one, and the page removes the note itself. */
const JUST_SIGNED_IN = '/auth/signed-in';

function onStorage(changed: () => void): () => void {
  window.addEventListener('storage', changed);
  return () => window.removeEventListener('storage', changed);
}

/**
 * Anna signed out with no network: the page changed, and her login stayed in the browser. So while a
 * sign-out is owed, each page waits for it before it shows, or asks for, anything: at a load, at a move
 * inside the app, and when the network comes back. With still no network the page shows, and asks in vain.
 */
export function FinishSignOut({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const path = usePathname();
  const isOwed = useSyncExternalStore(
    onStorage,
    () => owedSignOut() !== null,
    () => false,
  );
  /** The page on which the last try was made. */
  const [tried, setTried] = useState<string | null>(null);
  const waits = isOwed && tried !== path && path !== JUST_SIGNED_IN;

  useEffect(() => {
    if (!waits) return;
    let isGone = false;
    void finishSignOut(getPublicApiUrl()).then((ended) => {
      // The server drew this page with her login.
      if (ended) window.location.reload();
      else if (!isGone) setTried(path);
    });
    return () => {
      isGone = true;
    };
  }, [waits, path]);

  useEffect(() => {
    if (!isOwed) return;
    const again = () => setTried(null);
    window.addEventListener('online', again);
    return () => window.removeEventListener('online', again);
  }, [isOwed]);

  if (!waits) return children;
  return (
    <main className="flex min-h-screen items-center justify-center px-4">
      <p role="status" className="text-sm font-semibold text-muted">
        {t('publicApp.personalShell.loggingOut')}
      </p>
    </main>
  );
}
