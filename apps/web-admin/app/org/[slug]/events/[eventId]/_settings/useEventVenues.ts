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

/** The boxes the organiser changed: true to add the venue, false to take it off. */
type Ticks = Record<string, boolean>;

/** The venues of the Event with the changed boxes over them. */
function withTicks(stored: string[], ticks: Ticks): string[] {
  const added = Object.keys(ticks).filter((id) => ticks[id] && !stored.includes(id));
  return [...stored.filter((id) => ticks[id] !== false), ...added];
}

/** The club's venues, and those of the Event as stored. Null until both are read. */
function useVenueLists(eventId: string, orgId: string | null) {
  const apiUrl = getPublicApiUrl();
  const [club, setClub] = useState<ClubVenue[] | null>(null);
  const [stored, setStored] = useState<string[] | null>(null);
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

  return { club, stored, setStored, unread, retry: () => setAttempt((n) => n + 1) };
}

/**
 * The venues an Event is spread on, among the club's. `ticked` is null until both lists are read, and a
 * Save then leaves the venues as they are.
 *
 * THE RACE. The server takes the list whole, and a venue taken off loses its pistes. The page may have
 * been open for hours, and another organiser may have added a venue since. So the changed boxes alone
 * are kept, and a save puts them over the Event's venues as they are at that moment.
 */
export function useEventVenues(eventId: string, orgId: string | null) {
  const apiUrl = getPublicApiUrl();
  const { club, stored, setStored, unread, retry } = useVenueLists(eventId, orgId);
  const [ticks, setTicks] = useState<Ticks>({});

  const ticked = stored && withTicks(stored, ticks);
  const changed = Object.keys(ticks).length > 0;

  function toggle(id: string) {
    if (!stored) return;
    const { [id]: was, ...others } = ticks;
    setTicks(was === undefined ? { ...ticks, [id]: !stored.includes(id) } : others);
  }

  /** Saves the ticks. Answers the names of the venues still in use, which the server kept. */
  async function save(): Promise<{ failure: ApiFailure } | { kept: string[] }> {
    const path = `/api/v1/events/${eventId}/venues`;
    const now = await apiRequest<Array<{ id: string }>>(apiUrl, path);
    if (!now.ok) return { failure: now };
    const venueIds = withTicks(
      now.data.map((venue) => venue.id),
      ticks,
    );
    const r = await apiRequest<{ blocked?: Array<{ venueId: string }> }>(apiUrl, path, {
      method: 'PUT',
      body: { venueIds },
    });
    if (!r.ok) return { failure: r };
    const kept = (r.data.blocked ?? []).map((blocked) => blocked.venueId);
    setStored([...new Set([...venueIds, ...kept])]);
    setTicks({});
    return { kept: kept.map((id) => club?.find((venue) => venue.id === id)?.name ?? id) };
  }

  return { club, ticked, changed, unread, toggle, save, retry };
}

export type EventVenues = ReturnType<typeof useEventVenues>;
