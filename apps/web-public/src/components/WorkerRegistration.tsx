'use client';

import { usePathname } from 'next/navigation';
import { useEffect } from 'react';
import { isDisplayRoute } from '@/lib/display-routes';

/**
 * Registers the service worker (`public/sw.js`), on every page but the TV screens: the ONE place that
 * does. A new `version` is a new address, so a deploy brings a new worker; the phone's alert address
 * belongs to the registration, which stays the same one.
 */
export function WorkerRegistration({ version }: { version: string }): null {
  const onTv = isDisplayRoute(usePathname());
  useEffect(() => {
    if (onTv || !('serviceWorker' in navigator)) return;
    navigator.serviceWorker.register(`/sw.js?v=${version}`).catch((error: unknown) => {
      console.warn('[worker] not registered:', error);
    });
  }, [onTv, version]);
  return null;
}
