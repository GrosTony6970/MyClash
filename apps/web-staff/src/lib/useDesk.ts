'use client';

import { useCallback, useEffect, useState } from 'react';
import { failureFromError, type ApiFailure } from '@myclash/api-client';
import type { NextMatch } from '@myclash/types/checkin-roster';
import { api } from './api';
import { inTime, LIST_LIMIT_MS } from './desk-call';

export interface RosterEntry {
  personId: string;
  givenName: string;
  familyName: string;
  clubName: string | null;
  clubLogoUrl: string | null;
  photoUrl: string | null;
  arrived: boolean;
  arrivedAt: string | null;
  /** Marked present today on the Event's clock; false for an earlier day's arrival (547). */
  arrivedToday: boolean;
  via: string | null;
  /** The soonest bout this fighter is due on. Null when they have none. */
  next: NextMatch | null;
}

/** The roster, and whether the event outgrew what one screen can hold. */
export interface RosterList {
  entries: RosterEntry[];
  truncated: boolean;
}

/**
 * Pure I/O — no state.
 *
 * At module scope so the mount effects can call it directly:
 * `react-hooks/set-state-in-effect` is an ERROR here (max-warnings 0) and it
 * flags any setState-containing function invoked synchronously in an effect
 * body. Keeping the fetch state-free means the effect is honest rather than
 * written around the rule.
 */
function fetchRoster(): Promise<RosterList> {
  return inTime((init) => api.get<RosterList>('/api/v1/staff/checkin/roster', init), LIST_LIMIT_MS);
}

/**
 * The QR lane's write. Unlike the desk's own two this RETURNS its promise rather
 * than swallowing it: the scan overlay needs both the resolved person (to show
 * the face it just admitted) and the failure (to say WHY a pass bounced), and
 * a void-returning handler could give it neither.
 *
 * It deliberately does not `reload()`. A queue of ten scans would be ten
 * roster refetches on venue wifi, and the overlay is not showing the roster —
 * the desk reloads once when the overlay closes.
 */
const redeemPass = (token: string): Promise<RosterEntry> =>
  inTime((init) => api.post<RosterEntry>('/api/v1/staff/checkin/scan', { token }, init));

/** Takes an arrival back. The lane calls it as it is, for the same reason: the row says what happened. */
const undoScan = (personId: string): Promise<void> =>
  inTime((init) => api.post<void>(`/api/v1/staff/checkin/${personId}/undo`, {}, init));

/**
 * The check-in desk's data.
 *
 * Every write is followed by a refetch of the affected list rather than an
 * optimistic local edit. The desk is the one screen where two volunteers work
 * the same roster at once, so the server's answer — not this tablet's guess —
 * is what must appear: "already marked by someone else" has to be visible, and
 * an optimistic UI would hide exactly that.
 */
export function useDesk() {
  const reads = useDeskReads();
  const writes = useDeskWrites(reads);
  return { ...reads, ...writes, readError: reads.error, error: writes.error };
}

/**
 * The whole roster, held locally, plus the search box over it.
 *
 * ── Fetched once, not per keystroke ─────────────────────────────────────────
 * This used to send the search term to the server on a 250ms debounce and take
 * back at most 40 rows. It no longer does, and the reason is not speed: the
 * screen now groups the roster into tabs with a count on each, and a count is
 * only true of the list it was counted from. Search and filter run over the
 * same fetched array, so a tab reading "Not arrived (63)" has 63 rows behind
 * it. As a side effect the search stops touching the network at all, which is
 * the right behaviour on venue wifi.
 */
function useDeskReads() {
  const [query, setQuery] = useState('');
  // Null until a read has come: an empty list would say "everyone has arrived".
  const [roster, setRoster] = useState<RosterEntry[] | null>(null);
  const [truncated, setTruncated] = useState(false);
  const [error, setError] = useState<ApiFailure | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchRoster()
      .then((page) => {
        if (cancelled) return;
        setRoster(page.entries);
        setTruncated(page.truncated);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(failureFromError(err));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const reload = useCallback(async () => {
    const page = await fetchRoster();
    setRoster(page.entries);
    setTruncated(page.truncated);
    setError(null);
  }, []);

  /** The same read for a caller that waits for nothing: a failure is said, and the list stays. */
  const readAgain = useCallback((): void => {
    setError(null);
    reload().catch((err: unknown) => setError(failureFromError(err)));
  }, [reload]);

  /** A list that could not be read again after a write: said as a read, for the write is recorded. */
  const unread = useCallback((err: unknown): void => setError(failureFromError(err)), []);

  return { query, setQuery, roster, truncated, error, reload, readAgain, unread };
}

/**
 * Mark present and undo.
 *
 * Both refetch rather than editing local state optimistically. The desk is the
 * one screen where two volunteers work the same roster at once, so the server's
 * answer — not this tablet's guess — is what must appear: "already marked by
 * someone else" has to be visible, and an optimistic UI would hide exactly
 * that.
 */
function useDeskWrites({
  reload,
  unread,
}: Pick<ReturnType<typeof useDeskReads>, 'reload' | 'unread'>) {
  const [error, setError] = useState<ApiFailure | null>(null);

  // Void-returning on purpose: these are wired straight to onClick, and a
  // Promise-returning handler there is an eslint error (no-misused-promises)
  // because React neither awaits nor catches it. The catch below is what makes
  // a failed write visible instead of an unhandled rejection.
  const markArrived = useCallback(
    (personId: string, via: 'search' | 'qr' = 'search'): void => {
      setError(null);
      void inTime((init) => api.post(`/api/v1/staff/checkin/${personId}/arrive`, { via }, init))
        .then(() => reload().catch(unread))
        .catch((err: unknown) => setError(failureFromError(err)));
    },
    [reload, unread],
  );

  const undoArrival = useCallback(
    (personId: string): void => {
      setError(null);
      void undoScan(personId)
        .then(() => reload().catch(unread))
        .catch((err: unknown) => setError(failureFromError(err)));
    },
    [reload, unread],
  );

  return { error, markArrived, undoArrival, redeemPass, undoScan };
}
