'use client';

import { MaintenanceBanner } from '@myclash/ui';
import { getPublicApiUrl } from '@/lib/api-url';

/**
 * Client wrapper around the shared MaintenanceBanner.
 *
 * The banner reads the feature flags in the BROWSER, so it is handed the address
 * a browser can reach (`getPublicApiUrl`, see `src/lib/api-url.ts`).
 */
export function RuntimeBanner() {
  return <MaintenanceBanner apiUrl={getPublicApiUrl()} />;
}
