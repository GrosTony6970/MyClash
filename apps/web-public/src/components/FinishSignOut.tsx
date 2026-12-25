'use client';

import { usePathname } from 'next/navigation';
import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useI18n } from '@myclash/next-i18n/client';
import { getPublicApiUrl } from '@/lib/api-url';
import { isDisplayRoute } from '@/lib/display-routes';
import { finishSignOut } from '@/lib/phone-alerts';
import { owedSignOut } from './me/schedule-copy';

/** Where a mailed link lands, signed in: that login is a new one, and the page removes the note itself. */
const JUST_SIGNED_IN = '/auth/signed-in';
/**
 * Let go when the server fails, and not asked again: Ben must be able to sign in. His login takes the place of
 * the one that was left, and ending that one behind his form could end his.
 */
const SIGN_IN = '/login';
const AGAIN_MS = 5_000;

function onStorage(changed: () => void): () => void {
  window.addEventListener('storage', changed);
  return () => window.removeEventListener('storage', changed);
}

/**
 * Anna signed out with no network: the page changed, and her login stayed in the browser. While that
 * sign-out is owed, no page works before it is done: not at a load, not at a move inside the app. With no
 * network at all the page shows (nothing of hers can come), and the phone asks again every 5 seconds. With a
 * server that is slow, or fails, the page waits: its own reads would answer as Anna.
 *
 * At a load the page the server drew is on screen until React runs, and starts once before it is held: what
 * asks `/me` there stops with it. A TV screen is never held.
 */
export function FinishSignOut({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const path = usePathname();
  const isOwed = useSyncExternalStore(
    onStorage,
    () => owedSignOut() !== null,
    () => false,
  );
  /** The page shown although the sign-out is owed. */
  const [shown, setShown] = useState<string | null>(null);
  const asks = isOwed && path !== JUST_SIGNED_IN && !isDisplayRoute(path);

  useEffect(() => {
    if (!asks) return;
    let isGone = false;
    let timer: ReturnType<typeof setTimeout>;
    const ask = async () => {
      // An old browser that cannot ask must not hold the page for ever.
      const end = await finishSignOut(getPublicApiUrl()).catch(() => 'no-network' as const);
      if (end === 'ended') return window.location.reload();
      if (isGone) return;
      const letsGo = end === 'failed' && path === SIGN_IN;
      setShown(end === 'failed' && !letsGo ? null : path);
      if (end !== 'not-owed' && !letsGo) timer = setTimeout(() => void ask(), AGAIN_MS);
    };
    void ask();
    return () => {
      isGone = true;
      clearTimeout(timer);
    };
  }, [asks, path]);

  if (!asks || shown === path) return children;
  return (
    <main className="flex min-h-screen items-center justify-center px-4">
      <p role="status" className="text-sm font-semibold text-muted">
        {t('publicApp.personalShell.loggingOut')}
      </p>
    </main>
  );
}
