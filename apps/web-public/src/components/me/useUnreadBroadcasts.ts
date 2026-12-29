'use client';

import { apiRequest } from '@myclash/api-client';
import { useCallback, useEffect, useState } from 'react';

// Broadcasts carry no server-side read-state, so "unread" is tracked client-side:
// a single last-seen timestamp in localStorage, compared against each broadcast's
// createdAt. Viewing the inbox stamps the newest one and clears the nav badge.
const LAST_SEEN_KEY = 'myclash:notifications:lastSeenAt';
const SEEN_EVENT = 'myclash:notifications-seen';

interface BroadcastLite {
  id: string;
  createdAt: string;
}

function readLastSeen(): number {
  if (typeof window === 'undefined') return 0;
  try {
    return Number(window.localStorage.getItem(LAST_SEEN_KEY)) || 0;
  } catch {
    return 0;
  }
}

/**
 * Mark the messages the inbox shows as read and clear the nav badge. The mark is the date of the newest
 * one, the server's: with the phone's own clock, one that runs ahead hid the next messages.
 */
export function markBroadcastsSeen(shown: ReadonlyArray<{ createdAt: string }>): void {
  if (typeof window === 'undefined') return;
  try {
    const newest = Math.max(0, ...shown.map((b) => Date.parse(b.createdAt) || 0));
    window.localStorage.setItem(LAST_SEEN_KEY, String(newest));
  } catch {
    // ignore — private mode / storage disabled; badge just won't persist
  }
  window.dispatchEvent(new Event(SEEN_EVENT));
}

/** Count of broadcasts newer than the last-seen marker, for a nav unread badge.
 *  Refetches on window focus and zeroes instantly when the inbox is opened. */
export function useUnreadBroadcasts(apiUrl: string): number {
  const [unread, setUnread] = useState(0);

  const recompute = useCallback(
    async (signal?: AbortSignal) => {
      // Through the shared client: a login past its hour is renewed once and the read retried.
      // A raw fetch read the 401 as "signed out", so the badge stayed empty after an idle hour
      // (old-code review F2). Still refused (really signed out) or offline: the count stays.
      const r = await apiRequest<BroadcastLite[]>(apiUrl, '/api/v1/notifications/broadcasts', {
        signal,
      });
      if (!r.ok) return;
      const lastSeen = readLastSeen();
      const count = r.data.filter((b) => {
        const created = Date.parse(b.createdAt);
        return Number.isFinite(created) && created > lastSeen;
      }).length;
      setUnread(count);
    },
    [apiUrl],
  );

  useEffect(() => {
    const controller = new AbortController();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- async fetch updates the unread count after the server responds
    void recompute(controller.signal);

    const onSeen = () => setUnread(0);
    const onFocus = () => void recompute();
    window.addEventListener(SEEN_EVENT, onSeen);
    window.addEventListener('focus', onFocus);
    return () => {
      controller.abort();
      window.removeEventListener(SEEN_EVENT, onSeen);
      window.removeEventListener('focus', onFocus);
    };
  }, [recompute]);

  return unread;
}
