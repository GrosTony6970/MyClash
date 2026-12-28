'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '@myclash/api-client';
import type { RecapAnswer } from '@myclash/types/recap';
import { getPublicApiUrl } from '@/lib/api-url';
import { SCHEDULE_READ_LIMIT_MS } from '../watch-schedule';

export type RecapRead = 'loading' | 'failed' | RecapAnswer;

const isRecap = (body: unknown): body is RecapAnswer =>
  typeof body === 'object' &&
  body !== null &&
  typeof (body as RecapAnswer).ready === 'boolean' &&
  (!(body as RecapAnswer).ready || Array.isArray((body as { cards?: unknown }).cards));

/**
 * Her recap of one Event. The phone keeps no copy of it: with no network it is `failed`. A read that hangs is ended
 * after 20 seconds, as her list of Events is.
 */
export function useRecap(eventId: string): { read: RecapRead; retry: () => void } {
  const [read, setRead] = useState<RecapRead>('loading');
  const [asked, setAsked] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    let gone = false;
    const limit = setTimeout(() => controller.abort(), SCHEDULE_READ_LIMIT_MS);
    void apiRequest<unknown>(getPublicApiUrl(), `/api/v1/me/events/${eventId}/recap`, {
      signal: controller.signal,
    }).then((res) => {
      clearTimeout(limit);
      if (!gone) setRead(res.ok && isRecap(res.data) ? res.data : 'failed');
    });
    return () => {
      gone = true;
      clearTimeout(limit);
      controller.abort();
    };
  }, [eventId, asked]);

  const retry = useCallback(() => {
    setRead('loading');
    setAsked((n) => n + 1);
  }, []);

  return { read, retry };
}
