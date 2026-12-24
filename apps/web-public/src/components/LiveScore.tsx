'use client';

import type { ReactNode } from 'react';
import { useI18n } from '@myclash/next-i18n/client';
import { useKeptAt } from './KeptPageBanner';

/**
 * A live score the server drew: in a page the phone kept it is an old one, and says what it needs (ruling
 * 1761). `data-live-score` hides it in a copy before any script runs (`globals.css`).
 */
export function LiveScore({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  if (useKeptAt() === null) return <span data-live-score>{children}</span>;
  return (
    <span className="block max-w-40 text-right text-xs font-normal text-muted">
      {t('publicApp.noNetwork.live')}
    </span>
  );
}
