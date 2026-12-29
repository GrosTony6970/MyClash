'use client';

import { useCallback, useEffect, useState } from 'react';
import { failureFromError, type ApiFailure } from '@myclash/api-client';
import { api } from './api';
import { inTime, LIST_LIMIT_MS } from './desk-call';
import type { GearResult } from '@myclash/types/match-gear';
import type { RosterEntry } from './useDesk';

export type { GearResult };

export interface WeaponStatus {
  weaponId: string;
  weaponName: string;
  result: GearResult | null;
  reason: string | null;
  checkedAt: string | null;
}

export interface GearEntry {
  person: RosterEntry;
  weapons: WeaponStatus[];
}

/** The roster, and whether the event outgrew what one screen can hold. */
export interface GearList {
  entries: GearEntry[];
  truncated: boolean;
}

/** Pure I/O — see the same note in useDesk.ts for why this is not inside the hook. */
function fetchGearRoster(): Promise<GearList> {
  return inTime((init) => api.get<GearList>('/api/v1/staff/gear/roster', init), LIST_LIMIT_MS);
}

/**
 * The gear-check desk's data.
 *
 * Mirrors `useDesk` deliberately — one fetch, same refetch-after-write, and for
 * the same reason: two volunteers can work one roster at once, so the server's
 * answer must appear rather than this tablet's guess.
 */
export function useGear() {
  const reads = useGearReads();
  const writes = useGearWrites(reads);
  return { ...reads, ...writes, readError: reads.error };
}

type Seen = [personId: string, weaponId: string, seen: Pick<WeaponStatus, 'result' | 'reason'>];

/** The list with one recorded result on it, for when the list itself could not be read again. */
const withResult = (entries: GearEntry[], ...[personId, weaponId, seen]: Seen): GearEntry[] =>
  entries.map((entry) =>
    entry.person.personId === personId
      ? {
          ...entry,
          weapons: entry.weapons.map((w) => (w.weaponId === weaponId ? { ...w, ...seen } : w)),
        }
      : entry,
  );

/**
 * The whole roster with its per-weapon results, held locally.
 *
 * Fetched once rather than per keystroke, for the same reason as the desk: the
 * screen groups fighters into pass / conditional / fail / still-to-check tabs
 * and puts a count on each, and a count is only true of the list it was counted
 * from.
 */
function useGearReads() {
  const [query, setQuery] = useState('');
  // Null until a read has come: an empty list would say that nobody is entered.
  const [entries, setEntries] = useState<GearEntry[] | null>(null);
  const [truncated, setTruncated] = useState(false);
  const [error, setError] = useState<ApiFailure | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchGearRoster()
      .then((page) => {
        if (cancelled) return;
        setEntries(page.entries);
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
    const page = await fetchGearRoster();
    setEntries(page.entries);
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

  const show = useCallback(
    (...seen: Seen) => setEntries((all) => all && withResult(all, ...seen)),
    [],
  );

  return { query, setQuery, entries, truncated, error, reload, readAgain, unread, show };
}

/** Recording a result. Refetches rather than editing local state optimistically. */
function useGearWrites({
  reload,
  unread,
  show,
}: Pick<ReturnType<typeof useGearReads>, 'reload' | 'unread' | 'show'>) {
  /**
   * Resolves once the result is on the screen: null when it is recorded, else why it is not, for the
   * row to say. Never rejects. A write that is recorded and a list that could not be read again after
   * it is still null, and shows its result: a second tap would record a second check.
   */
  const recordCheck = useCallback(
    async (
      personId: string,
      weaponId: string,
      result: GearResult,
      reason?: string,
    ): Promise<ApiFailure | null> => {
      const body = { result, ...(reason ? { reason } : {}) };
      try {
        await inTime((init) => api.post(`/api/v1/staff/gear/${personId}/${weaponId}`, body, init));
      } catch (err) {
        return failureFromError(err);
      }
      try {
        await reload();
      } catch (err) {
        show(personId, weaponId, { result, reason: reason ?? null });
        unread(err);
      }
      return null;
    },
    [reload, show, unread],
  );

  return { recordCheck };
}
