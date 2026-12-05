'use client';

import { useSyncExternalStore } from 'react';

/** Visibility as an external store, so the interval is DERIVED in render rather
 *  than pushed through an effect (`react-hooks/set-state-in-effect` is an error
 *  here, and a subscription is what useSyncExternalStore is for). The bout page's
 *  poll cadence reads it (`use-match-live-channel.ts`, `use-match-orders.ts`). */
function subscribeVisibility(onChange: () => void): () => void {
  document.addEventListener('visibilitychange', onChange);
  return () => document.removeEventListener('visibilitychange', onChange);
}

export function useDocumentVisible(): boolean {
  return useSyncExternalStore(
    subscribeVisibility,
    () => document.visibilityState === 'visible',
    // Server render: assume visible, so the first client paint agrees with the
    // markup and the interval only ever narrows after hydration.
    () => true,
  );
}
