'use client';

import { useEffect, useState } from 'react';
import { useI18n } from '@myclash/next-i18n/client';
import { apiRequest, failureMessage } from '@myclash/api-client';
import { getPublicApiUrl } from '@/lib/api-url';
import type { EventRow } from './event-settings-form';

/**
 * The Event as stored, from the club's own Event list. Not from `GET /events/:id`: that is the public
 * read, and it answers a lapsed login as it answers a stranger, so a form would be filled and its Save
 * refused. Read again when `status` changes: the page has two other buttons that change it. One read
 * at a time: a new one drops the one before, so an old answer never lands over a saved value.
 */
export function useEventRow(eventId: string, orgId: string | null, status: string | undefined) {
  const { t } = useI18n();
  const [row, setRow] = useState<EventRow | null>(null);
  const [unread, setUnread] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!orgId) return;
    const controller = new AbortController();
    void apiRequest<EventRow[]>(getPublicApiUrl(), `/api/v1/organizations/${orgId}/events`, {
      signal: controller.signal,
    }).then((r) => {
      if (controller.signal.aborted) return;
      const found = r.ok ? r.data.find((event) => event.id === eventId) : undefined;
      if (found) setRow(found);
      const why = t('organizer.eventHub.settings.unread');
      setUnread(found ? null : r.ok ? why : failureMessage(r, t, why));
    });
    return () => controller.abort();
  }, [eventId, orgId, status, attempt, t]);

  return { row, setRow, unread, reread: () => setAttempt((n) => n + 1) };
}
