'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { apiRequest } from '@myclash/api-client';
import { useI18n } from '@myclash/next-i18n/client';
import { ReadFailed } from '@/components/me/ReadFailed';

export interface StoredRating {
  rating: number;
  comment: string | null;
}

/**
 * Her rating of a Workshop, read before its form (`children`) is drawn: a send replaces the stored rating
 * and comment, so the form is never offered over a rating that was not read.
 */
export function MyWorkshopRating({
  workshopId,
  api,
  children,
}: {
  workshopId: string;
  api: string;
  children: (stored: StoredRating | null) => ReactNode;
}) {
  const { t } = useI18n();
  const [read, setRead] = useState<{ stored: StoredRating | null } | 'failed' | null>(null);
  const [asked, setAsked] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    void apiRequest<StoredRating | null>(api, `/api/v1/workshops/${workshopId}/my-feedback`, {
      signal: controller.signal,
    }).then((res) => {
      if (res.ok) setRead({ stored: res.data ?? null });
      else if (res.kind !== 'aborted') setRead('failed');
    });
    return () => controller.abort();
  }, [api, workshopId, asked]);

  if (read === 'failed') {
    return (
      <ReadFailed
        title={t('publicApp.me.workshops.rateLoadError')}
        onRetry={() => setAsked((n) => n + 1)}
      />
    );
  }
  return read && children(read.stored);
}
