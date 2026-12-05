'use client';

/**
 * The declared pair of a team bout, kept live on the public bout page (slice 5; ruling 1252,
 * Calls 18, 28). It starts from the pair in the summary the server rendered, and reads
 * `GET matches/:id/orders` again:
 *   - on each change of the bout's `match_orders` rows (its own channel `match-orders:<id>`);
 *   - once when that channel FIRST says `SUBSCRIBED`, so a page rendered just before the reveal
 *     and subscribed just after it still gets the pair (Call 28: the reveal's own read; the page's
 *     other live parts read only on a reconnect);
 *   - through `useRealtimeWithFallback`'s backfill on a reconnect and its poll while the socket is
 *     dead (its default interval), never by a read of its own.
 *   - on a bout hidden from the public (ruling 92, as `bout-poll.ts`): the anonymous channel never
 *     carries its rows, so a club member's page polls the door at the page's fallback cadence
 *     (`fallbackPollMs`) while the bout is watched (T12-T14 review I-1).
 * Reads are coalesced: one at a time, and a burst during a read makes one more, so the last
 * answer is the server's latest. A failed read keeps the pair shown. Not watched (an ended bout, a
 * bout of Fighters): no channel, no read.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiRequest } from '@myclash/api-client';
import { fallbackPollMs } from '@myclash/ui';
import type { DeclaredOrders, DeclaredOrdersAnswer } from '@myclash/types/lineups';
import { getPublicApiUrl } from '@/lib/api-url';
import { useRealtimeWithFallback } from '@/lib/supabase-browser';
import type { MatchRow } from './match-row';
import { useDocumentVisible } from './use-document-visible';

export function useMatchOrders(
  matchId: string,
  initial: DeclaredOrdersAnswer | undefined,
  watch: boolean,
  match: Pick<MatchRow, 'status' | 'hiddenFromPublic'>,
): DeclaredOrders | null {
  const apiUrl = getPublicApiUrl();
  const [orders, setOrders] = useState(initial === 'unknown' ? null : (initial ?? null));
  const inFlight = useRef(false);
  const owed = useRef(false);
  const read = useCallback(async () => {
    if (inFlight.current) {
      owed.current = true;
      return;
    }
    inFlight.current = true;
    try {
      do {
        owed.current = false;
        const res = await apiRequest<{ orders: DeclaredOrders | null }>(
          apiUrl,
          `/api/v1/matches/${matchId}/orders`,
        );
        if (res.ok) setOrders(res.data.orders);
      } while (owed.current);
    } finally {
      inFlight.current = false;
    }
  }, [apiUrl, matchId]);

  const status = useRealtimeWithFallback({
    channelName: `match-orders:${matchId}`,
    table: 'match_orders',
    filter: `match_id=eq.${matchId}`,
    onEvent: () => void read(),
    onFallbackPoll: () => void read(),
    enabled: watch,
  });

  // Call 28: the first SUBSCRIBED only. A later one is a reconnect, which the hook backfills.
  const subscribedOnce = useRef(false);
  useEffect(() => {
    if (status !== 'SUBSCRIBED' || subscribedOnce.current) return;
    subscribedOnce.current = true;
    void read();
  }, [status, read]);

  useHiddenPoll(read, watch && match.hiddenFromPublic, match.status);
  return orders;
}

/** A bout hidden from the public: the door read at the page's fallback cadence, while `on`. */
function useHiddenPoll(read: () => Promise<void>, on: boolean, status: MatchRow['status']) {
  const visible = useDocumentVisible();
  const pollMs = on ? fallbackPollMs({ status, visible }) : null;
  useEffect(() => {
    if (pollMs === null) return;
    const timer = setInterval(() => void read(), pollMs);
    return () => clearInterval(timer);
  }, [pollMs, read]);
}
