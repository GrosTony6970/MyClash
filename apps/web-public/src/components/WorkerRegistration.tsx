'use client';

import { usePathname } from 'next/navigation';
import { useEffect } from 'react';
import { isDisplayRoute } from '@/lib/display-routes';
import { keptAt } from '@/lib/kept-pages';

/**
 * Registers the service worker (`public/sw.js`), on every page but the TV screens: the ONE place that
 * does. A new `version` is a new address, so a deploy brings a new worker; the phone's alert address
 * belongs to the registration, which stays the same one.
 */
export function WorkerRegistration({ version }: { version: string }): null {
  const onTv = isDisplayRoute(usePathname());
  useEffect(() => {
    if (onTv || !('serviceWorker' in navigator)) return;
    // A page the phone kept names the version of its day: not the one to register.
    if (keptAt(window.location.pathname) !== null) return;
    navigator.serviceWorker.register(`/sw.js?v=${version}`).catch((error: unknown) => {
      console.warn('[worker] not registered:', error);
    });
  }, [onTv, version]);
  return null;
}
