'use client';

import { useEffect, useState } from 'react';
import { apiRequest, failureMessage } from '@myclash/api-client';
import { useI18n } from '@myclash/next-i18n/client';
import { ReadFailed } from '@/components/ReadFailed';
import { UncheckedInstructorsNotice } from '@/components/UncheckedFightersNotice';
import { getPublicApiUrl } from '@/lib/api-url';

/**
 * The rule-8 notice for a screen that picks referees without the referee board, which carries the names:
 * the Pools page's bouts. Their light read is the crews' conflicts.
 */
export function UncheckedInstructorsOfEvent({ eventId }: { eventId: string }) {
  const { t } = useI18n();
  const [names, setNames] = useState<string[]>();
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    void apiRequest<{ uncheckedInstructors?: string[] }>(
      getPublicApiUrl(),
      `/api/v1/events/${eventId}/referee-crew-conflicts`,
      { signal: controller.signal },
    ).then((r) => {
      if (r.ok) setNames(r.data.uncheckedInstructors);
      setError(r.ok ? null : failureMessage(r, t, t('organizer.poolsPage.refereesLoadFailed')));
    });
    return () => controller.abort();
  }, [eventId, t, attempt]);

  if (error) return <ReadFailed message={error} onRetry={() => setAttempt((n) => n + 1)} />;
  return <UncheckedInstructorsNotice names={names} />;
}
