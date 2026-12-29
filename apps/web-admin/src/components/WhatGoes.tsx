'use client';

import { useEffect, useState } from 'react';
import { apiRequest } from '@myclash/api-client';
import type { RemovalCounts } from '@myclash/types';
import { useI18n, type Translator } from '@myclash/next-i18n/client';
import { getPublicApiUrl } from '@/lib/api-url';

/** Each line that has something to lose. Count last: `t()` has no plural. */
function lines(counts: RemovalCounts, t: Translator): string[] {
  const { entries, pools, bouts, timedBouts, duties } = counts;
  return [
    entries > 0 && t('organizer.whatGoes.entries', { count: entries }),
    pools > 0 && t('organizer.whatGoes.pools', { count: pools }),
    bouts > 0 && t('organizer.whatGoes.bouts', { count: bouts, timed: timedBouts }),
    duties > 0 && t('organizer.whatGoes.duties', { count: duties }),
  ].filter((line) => line !== false);
}

/**
 * The numbers under a question that deletes (UX U20): of one phase, or of the whole Tournament. Mounted
 * with the question, so it reads what is there now. A read that fails is said: "nothing goes" would be a
 * guess.
 */
export function WhatGoes({
  tournamentId,
  phaseId,
}: {
  tournamentId: string;
  /** Null: the page does not know the phase yet, so nothing is counted. Absent: the whole Tournament. */
  phaseId?: string | null;
}) {
  const { t } = useI18n();
  const [read, setRead] = useState<RemovalCounts | 'failed' | null>(null);
  useEffect(() => {
    if (phaseId === null) return;
    const controller = new AbortController();
    const path = `/api/v1/tournaments/${tournamentId}/removal-counts${phaseId ? `?phaseId=${phaseId}` : ''}`;
    void apiRequest<RemovalCounts>(getPublicApiUrl(), path, { signal: controller.signal }).then(
      (r) => {
        if (r.ok) setRead(r.data);
        else if (r.kind !== 'aborted') setRead('failed');
      },
    );
    return () => controller.abort();
  }, [tournamentId, phaseId]);

  if (read === null) return null;
  if (read === 'failed') {
    return <p className="mt-3 text-sm text-warning">{t('organizer.whatGoes.unread')}</p>;
  }
  const going = lines(read, t);
  if (going.length === 0) return null;
  return (
    <ul
      role="status"
      className="mt-3 list-disc space-y-0.5 pl-5 text-left text-sm font-medium text-foreground"
    >
      {going.map((line) => (
        <li key={line}>{line}</li>
      ))}
    </ul>
  );
}
