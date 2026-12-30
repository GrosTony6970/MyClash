'use client';
import { useCallback, useEffect, useState } from 'react';
import { mergeRealtimePatch } from './live-board-merge';
import type {
  BoardRow,
  LiveBoardAccount,
  LiveBoardPayload,
  LiveBoardProgress,
  MatchChange,
} from './types';
import { apiRequest, type ApiFailure, fetchRenewingLogin } from '@myclash/api-client';
import { getPublicApiUrl } from '@/lib/api-url';

const API = getPublicApiUrl();

/**
 * Two coordinated sources behind one row-state:
 *   • an always-on 7 s structural poll (rollover, health, attention, next-up,
 *     and a score fallback when the socket is down) — the source of truth;
 *   • `applyMatchChange`, fed by the per-lice anon realtime subscriber, patches
 *     a single score cell instantly between polls.
 * `acknowledge` and `setLiceScorer` are the writes: optimistic, reconciled on
 * failure, and a refused one is handed to `onRefused` for the board to say
 * (ruling 378). Errors keep the last-known rows on screen — the board never blanks.
 */
export function useLiveBoard(eventId: string, onRefused?: (refusal: ApiFailure) => void) {
  const [rows, setRows] = useState<BoardRow[] | null>(null);
  const [progress, setProgress] = useState<LiveBoardProgress | null>(null);
  const [accounts, setAccounts] = useState<LiveBoardAccount[]>([]);
  const [eventSlug, setEventSlug] = useState<string | null>(null);
  const [error, setError] = useState<'refresh' | 'forbidden' | null>(null);
  /** When the rows on screen were read, and how many reads have failed since (UX U7). */
  const [freshness, setFreshness] = useState<{ readAt: number | null; failed: number }>({
    readAt: null,
    failed: 0,
  });
  const readFailed = useCallback(() => {
    setError('refresh'); // keep last-known rows, never blank
    setFreshness((f) => ({ ...f, failed: f.failed + 1 }));
  }, []);

  const refetch = useCallback(async () => {
    try {
      const res = await fetchRenewingLogin(API, `/api/v1/events/${eventId}/live-board`, {
        credentials: 'include',
      });
      if (res.status === 403) {
        setError('forbidden');
        return;
      }
      if (!res.ok) return readFailed();
      const data = (await res.json()) as Partial<LiveBoardPayload>;
      setRows(data.rows ?? []);
      setProgress(data.progress ?? null);
      setAccounts(data.accounts ?? []);
      setEventSlug(data.eventSlug ?? null);
      setError(null);
      setFreshness({ readAt: Date.now(), failed: 0 });
    } catch {
      readFailed();
    }
  }, [eventId, readFailed]);

  // Always-on structural poll (rollover, health, attention, scores fallback).
  // The initial fetch is deferred to a 0ms timer rather than called inline so
  // the setState it triggers isn't flagged as a synchronous set-state-in-effect.
  useEffect(() => {
    const initial = window.setTimeout(() => void refetch(), 0);
    const id = window.setInterval(() => void refetch(), 7000);
    return () => {
      window.clearTimeout(initial);
      window.clearInterval(id);
    };
  }, [refetch]);

  // Instant score patch from a per-lice realtime subscriber.
  const applyMatchChange = useCallback(
    (change: MatchChange) => {
      setRows((prev) => {
        if (!prev) return prev;
        const { rows: next, shouldRefetch } = mergeRealtimePatch(prev, change);
        if (shouldRefetch) void refetch();
        return next;
      });
    },
    [refetch],
  );

  const acknowledge = useCallback(
    async (staffAccountId: string) => {
      // optimistic: clear the flag locally, revert on failure
      setRows(
        (prev) =>
          prev?.map((r) =>
            r.scorer?.accountId === staffAccountId ? { ...r, attention: null } : r,
          ) ?? prev,
      );
      const r = await apiRequest(
        API,
        `/api/v1/events/${eventId}/live/attention/${staffAccountId}/ack`,
        { method: 'POST' },
      );
      if (r.ok) return;
      onRefused?.(r);
      void refetch(); // revert to server truth
    },
    [eventId, onRefused, refetch],
  );

  /** "Seen" on a winner decision: gone from the board at once, back if the server refuses. */
  const acknowledgeDecision = useCallback(
    async (recordId: string) => {
      setRows(
        (prev) =>
          prev?.map((row) => ({
            ...row,
            decisions: row.decisions.filter(({ id }) => id !== recordId),
          })) ?? prev,
      );
      const answer = await apiRequest(
        API,
        `/api/v1/events/${eventId}/live/decisions/${recordId}/ack`,
        { method: 'POST' },
      );
      if (answer.ok) return;
      onRefused?.(answer);
      void refetch();
    },
    [eventId, onRefused, refetch],
  );

  /**
   * Put a scorer on a piste, or clear it.
   *
   * Optimistic like `acknowledge`, and reverting the same way — by re-fetching
   * server truth rather than restoring a snapshot. On a live surface a
   * three-second-old snapshot is worse than a seven-second-old server read, and
   * the always-on poll already owns this state.
   *
   * `health: null` in the optimistic row is the load-bearing part: the incoming
   * tablet has reported nothing yet, and inheriting the previous scorer's green
   * is the one lie this board must not tell.
   *
   * Resolves to the ids it displaced so the caller can say so — replacing a
   * piste's assignments drops any co-scorer the staff page had set.
   */
  const setLiceScorer = useCallback(
    async (liceId: string, staffAccountId: string | null): Promise<string[]> => {
      const next = accounts.find((a) => a.accountId === staffAccountId) ?? null;
      setRows(
        (prev) =>
          prev?.map((r) =>
            r.lice.id === liceId
              ? {
                  ...r,
                  scorer: next
                    ? {
                        accountId: next.accountId,
                        name: next.name,
                        username: next.username,
                        status: next.status,
                        lastSeenAt: next.lastSeenAt,
                        otherCount: 0,
                        others: [],
                      }
                    : null,
                  health: null,
                  attention: null,
                }
              : r,
          ) ?? prev,
      );
      const r = await apiRequest<{ removedAccountIds?: string[] }>(
        API,
        `/api/v1/events/${eventId}/live/lices/${liceId}/scorer`,
        { method: 'PUT', body: { staffAccountId } },
      );
      if (!r.ok) onRefused?.(r);
      void refetch(); // server truth, after a yes and after a no
      return r.ok ? (r.data.removedAccountIds ?? []) : [];
    },
    [accounts, eventId, onRefused, refetch],
  );

  return {
    rows,
    progress,
    accounts,
    eventSlug,
    error,
    freshness,
    refetch,
    acknowledge,
    acknowledgeDecision,
    setLiceScorer,
    applyMatchChange,
  };
}
