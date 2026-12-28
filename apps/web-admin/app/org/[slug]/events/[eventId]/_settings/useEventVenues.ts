'use client';

import { useEffect, useState } from 'react';
import { apiRequest, type ApiFailure } from '@myclash/api-client';
import { getPublicApiUrl } from '@/lib/api-url';

export interface ClubVenue {
  id: string;
  name: string;
  hosts_tournament: boolean;
  hosts_workshop: boolean;
}

const sameSet = (a: string[], b: string[]) =>
  a.length === b.length && a.every((id) => b.includes(id));

/**
 * The venues an Event is spread on, among the club's. `ticked` is null until both lists are read: the
 * list is saved whole, so a Save before that leaves the venues as they are.
 */
export function useEventVenues(eventId: string, orgId: string | null) {
  const apiUrl = getPublicApiUrl();
  const [club, setClub] = useState<ClubVenue[] | null>(null);
  const [stored, setStored] = useState<string[] | null>(null);
  const [edited, setEdited] = useState<string[] | null>(null);
  const [unread, setUnread] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!orgId) return;
    const controller = new AbortController();
    const options = { signal: controller.signal };
    void Promise.all([
      apiRequest<ClubVenue[]>(apiUrl, `/api/v1/organizations/${orgId}/venues`, options),
      apiRequest<Array<{ id: string }>>(apiUrl, `/api/v1/events/${eventId}/venues`, options),
    ]).then(([clubRes, eventRes]) => {
      if (controller.signal.aborted) return;
      const read = clubRes.ok && eventRes.ok;
      setUnread(!read);
      if (!read) return;
      setClub(clubRes.data);
      setStored(eventRes.data.map((venue) => venue.id));
    });
    return () => controller.abort();
  }, [apiUrl, eventId, orgId, attempt]);

  const ticked = edited ?? stored;
  const changed = edited !== null && stored !== null && !sameSet(edited, stored);

  function toggle(id: string) {
    if (!ticked) return;
    setEdited(ticked.includes(id) ? ticked.filter((x) => x !== id) : [...ticked, id]);
  }

  /** Saves the ticks. Answers the names of the venues still in use, which the server kept. */
  async function save(): Promise<{ failure: ApiFailure } | { kept: string[] }> {
    const r = await apiRequest<{ blocked?: Array<{ venueId: string }> }>(
      apiUrl,
      `/api/v1/events/${eventId}/venues`,
      { method: 'PUT', body: { venueIds: edited } },
    );
    if (!r.ok) return { failure: r };
    const kept = (r.data.blocked ?? []).map((blocked) => blocked.venueId);
    setStored([...new Set([...(edited ?? []), ...kept])]);
    setEdited(null);
    return { kept: kept.map((id) => club?.find((venue) => venue.id === id)?.name ?? id) };
  }

  return { club, ticked, changed, unread, toggle, save, retry: () => setAttempt((n) => n + 1) };
}

export type EventVenues = ReturnType<typeof useEventVenues>;
