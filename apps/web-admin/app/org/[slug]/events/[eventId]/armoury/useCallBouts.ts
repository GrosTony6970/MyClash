'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '@myclash/api-client';
import type { TournamentBracketSlotWire } from '@myclash/types/bracket-side';
import { getPublicApiUrl } from '@/lib/api-url';
import type { PoolRead } from './proposed-bouts';

const apiUrl = getPublicApiUrl();

export interface CallBouts {
  pools: PoolRead[];
  bracket: { slots: TournamentBracketSlotWire[] } | null;
  /** A read failed: the picker may miss bouts, and says so. */
  partial: boolean;
}

/**
 * The bouts the call picker offers: the Pools' and the bracket's (`pools-with-matches`, `bracket`;
 * the Matches tab's and the Bracket page's reads). Null until both answer; read again on `reload`
 * (each "New call"). A failed read keeps the bouts read before and marks the answer `partial`.
 */
export function useCallBouts(tournamentId: string) {
  const [bouts, setBouts] = useState<CallBouts | null>(null);
  // State is set in the answer's callback only: set from the effect's own turn, it would render twice.
  const reload = useCallback(() => {
    const base = `/api/v1/tournaments/${tournamentId}`;
    return Promise.all([
      apiRequest<PoolRead[]>(apiUrl, `${base}/pools-with-matches`),
      apiRequest<{ slots: TournamentBracketSlotWire[] } | null>(apiUrl, `${base}/bracket`),
    ]).then(([pools, bracket]) =>
      setBouts((before) => ({
        pools: pools.ok ? pools.data : (before?.pools ?? []),
        bracket: bracket.ok ? bracket.data : (before?.bracket ?? null),
        partial: !pools.ok || !bracket.ok,
      })),
    );
  }, [tournamentId]);
  useEffect(() => {
    void reload();
  }, [reload]);
  return { bouts, reload };
}
