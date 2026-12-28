'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiRequest, fetchRenewingLogin } from '@myclash/api-client';
import type { ProgrammeBlock } from '@myclash/types';
import { getPublicApiUrl } from '@/lib/api-url';
import { forgetMyEvents, keepMyEvents, keptMyEvents } from './my-events-copy';
import { departureMark, onDeparture } from './schedule-copy';
import type { MyEvent, UpcomingAnswer, UpcomingItem } from './types';
import { SCHEDULE_READ_LIMIT_MS } from './watch-schedule';

/** The phone's copy of her Events, when it holds this one. */
function copyWith(slug?: string): MyEvent[] | null {
  const held = slug ? keptMyEvents() : null;
  return held?.some(({ event }) => event.slug === slug) ? held : null;
}

interface MyEventsRead {
  events: MyEvent[] | null;
  loading: boolean;
  error: boolean;
  /** The failed read is the server's "nobody here": a login that ended, which no Retry brings back. */
  signedOut: boolean;
  retry: () => void;
}

/**
 * All events the signed-in user is involved in (competitor / referee / workshops). A failed read,
 * or a body that is not a list, is `error` (ruling 461): the page says so and offers `retry`,
 * never "no Events". Read through `apiRequest`, so a login over an hour old is renewed.
 *
 * With `slug`, the page of one Event: when the phone's copy holds that Event it shows first, and stays when
 * the network gives no answer (ruling 1760). A copy that does not hold it says nothing: she may have joined
 * since. A read that hangs is ended after 20 seconds. Only the server's own "nobody here" takes the copy away.
 */
export function useMyEvents(slug?: string): MyEventsRead {
  const [events, setEvents] = useState<MyEvent[] | null>(null);
  const [error, setError] = useState(false);
  const [signedOut, setSignedOut] = useState(false);
  const [asked, setAsked] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    let gone = false;
    const copy = copyWith(slug);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the copy lives in the phone's store, which the server's render cannot read
    if (copy) setEvents((shown) => shown ?? copy);
    const since = departureMark();
    const limit = setTimeout(() => controller.abort(), SCHEDULE_READ_LIMIT_MS);
    void apiRequest<unknown>(getPublicApiUrl(), '/api/v1/me/events', {
      signal: controller.signal,
    }).then((res) => {
      clearTimeout(limit);
      // The page left, or she left this phone: the answer is nobody's.
      if (gone || departureMark() !== since) return;
      const list = res.ok && Array.isArray(res.data) ? (res.data as MyEvent[]) : null;
      if (list) keepMyEvents(list);
      const nobody = !res.ok && res.kind === 'unauthenticated' && res.status === 401;
      if (nobody) forgetMyEvents();
      if (!list && !nobody && copy) return;
      setError(list === null);
      setSignedOut(nobody);
      setEvents(list ?? []);
    });
    return () => {
      gone = true;
      clearTimeout(limit);
      controller.abort();
    };
  }, [asked, slug]);

  const retry = useCallback(() => {
    setError(false);
    setEvents(null);
    setAsked((n) => n + 1);
  }, []);

  // She left while the page was open: her Events leave the screen.
  useEffect(() => onDeparture(retry), [retry]);

  return { events, loading: events === null, error, signedOut, retry };
}

/** The event's programme blocks (lunch, ceremonies, competition windows…),
 *  read from the public programme endpoint. Used to weave non-commitment
 *  context (break/admin blocks) into the personal schedule. */
export function useProgramme(eventId: string | null): {
  blocks: ProgrammeBlock[];
  loading: boolean;
} {
  const [blocks, setBlocks] = useState<ProgrammeBlock[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!eventId) return;
    const controller = new AbortController();
    fetchRenewingLogin(getPublicApiUrl(), `/api/v1/events/${eventId}/programme`, {
      credentials: 'include',
      signal: controller.signal,
    })
      .then(async (res) => {
        if (res.ok) {
          const data = (await res.json()) as ProgrammeBlock[];
          setBlocks(Array.isArray(data) ? data : []);
        }
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setLoading(false);
      });
    return () => controller.abort();
  }, [eventId]);

  return { blocks, loading };
}

const isUpcomingAnswer = (body: unknown): body is UpcomingAnswer =>
  typeof body === 'object' &&
  body !== null &&
  Array.isArray((body as UpcomingAnswer).items) &&
  typeof (body as UpcomingAnswer).partial === 'boolean';

/**
 * Cross-event upcoming commitments for the dashboard "Next up". `partial`: an Event of hers could
 * not be read, the others are listed (ruling 1143). A failed read, or a body of another shape, is
 * `failed` (ruling 1138): the dashboard says so and offers `retry`, never "nothing next".
 */
export function useUpcoming(limit = 4): {
  items: UpcomingItem[] | null;
  partial: boolean;
  failed: boolean;
  retry: () => void;
} {
  const [answer, setAnswer] = useState<UpcomingAnswer | null>(null);
  const [failed, setFailed] = useState(false);
  const [asked, setAsked] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    void apiRequest<unknown>(getPublicApiUrl(), `/api/v1/me/upcoming?limit=${limit}`, {
      signal: controller.signal,
    }).then((res) => {
      if (!res.ok && res.kind === 'aborted') return;
      const read = res.ok && isUpcomingAnswer(res.data) ? res.data : null;
      setFailed(read === null);
      setAnswer(read);
    });
    return () => controller.abort();
  }, [limit, asked]);

  const retry = useCallback(() => {
    setFailed(false);
    setAnswer(null);
    setAsked((n) => n + 1);
  }, []);

  return { items: answer?.items ?? null, partial: answer?.partial ?? false, failed, retry };
}
