'use client';

import { usePathname } from 'next/navigation';
import { useEffect, useSyncExternalStore } from 'react';
import { Button } from '@myclash/ui';
import { localeToBcp47 } from '@myclash/time';
import { useI18n } from '@myclash/next-i18n/client';
import { keptAt, leavePage, onMove } from '@/lib/kept-pages';

const notOnTheServer = () => null;

/** When the page on screen was kept, or null for one the network gave. */
export function useKeptAt(): number | null {
  const path = usePathname();
  return useSyncExternalStore(onMove, () => keptAt(path), notOnTheServer);
}

/**
 * "No network. This page is as it was at 10:42." (ruling 1760), above a page the phone kept, and no other.
 * On the phone's clock, as the schedule's "Updated 10:42"; with the day when it is another one.
 */
export function KeptPageBanner() {
  const { t, locale } = useI18n();
  const path = usePathname();
  const at = useKeptAt();
  // The reader left the copy: the live scores of the page he is on now show (`globals.css`).
  useEffect(() => {
    if (keptAt(path) === null) document.documentElement.removeAttribute('data-kept-at');
  }, [at, path]);
  useEffect(() => () => leavePage(path), [path]);
  if (at === null) return null;
  const kept = new Date(at);
  const today = kept.toDateString() === new Date().toDateString();
  const time = new Intl.DateTimeFormat(localeToBcp47(locale), {
    ...(today ? {} : { day: 'numeric', month: 'short' }),
    hour: '2-digit',
    minute: '2-digit',
  }).format(kept);
  return (
    <div
      role="status"
      className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-warning/40 bg-warning/10 px-4 py-2 text-sm text-foreground"
    >
      <p>
        {t(today ? 'publicApp.noNetwork.keptPage' : 'publicApp.noNetwork.keptPageOn', { time })}
      </p>
      <Button
        variant="outline"
        size="sm"
        className="min-h-11"
        onClick={() => window.location.reload()}
      >
        {t('publicApp.noNetwork.retry')}
      </Button>
    </div>
  );
}
