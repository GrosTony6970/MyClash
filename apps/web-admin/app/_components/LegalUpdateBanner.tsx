'use client';

import { usePathname } from 'next/navigation';
import { acceptLegal, onLegalAccepted, readPendingLegal } from '@myclash/api-client';
import { useI18n } from '@myclash/next-i18n/client';
import { LegalUpdateBanner as Banner } from '@myclash/ui';
import { getPublicApiUrl } from '@/lib/api-url';
import { isDisplayRoute } from '../../src/components/AppLegalFooter';
import { currentLegalVersionFields, getLegalUrl } from '../../src/lib/legal-url';

const readPending = (signal: AbortSignal) => readPendingLegal(getPublicApiUrl(), signal);
const accept = () => acceptLegal(getPublicApiUrl(), currentLegalVersionFields());

/** The shared banner with this app's addresses. Not on a hall screen: nobody there can answer it. */
export function LegalUpdateBanner() {
  const { t, locale } = useI18n();
  if (isDisplayRoute(usePathname())) return null;
  return (
    <Banner
      t={t}
      urlOf={(kind) => getLegalUrl(kind, locale)}
      readPending={readPending}
      accept={accept}
      onAccepted={onLegalAccepted}
    />
  );
}
