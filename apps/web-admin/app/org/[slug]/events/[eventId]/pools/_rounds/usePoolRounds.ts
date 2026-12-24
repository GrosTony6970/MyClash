'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { apiRequest } from '@myclash/api-client';
import type { PoolRound, PoolRoundState } from '@myclash/types/tournament-format';
import { getPublicApiUrl } from '@/lib/api-url';
import { forgetLanded, writeAddress } from '@/lib/address-write';

const apiUrl = getPublicApiUrl();

/** The round the address asks for (`?round=2`): 1 when it names none, or one the format lacks. */
export function roundOfAddress(asked: string | null, rounds: number): PoolRound {
  const round = Number(asked ?? '1');
  return (Number.isInteger(round) && round >= 1 && round <= rounds ? round : 1) as PoolRound;
}

/**
 * The pool rounds of a Tournament on the Pools page (S2 part 2, Task 16): each round's state
 * (`GET …/pool-rounds`), and the round shown, kept in the address (`?round=2`; the hash stays the
 * tab's). A Tournament of one round reads nothing: the page is the one of before.
 *
 * The race named: of two reads that cross, the one that started later wins, and one that fails drops
 * nothing (as `useShownView`). So a write of a Tournament she left reads nothing here: its read would be
 * the newest, and take the place of the one of the Tournament shown.
 * Round 1's last bout ending while round 2 is open is `RoundBeforeWatch`'s.
 */
export function usePoolRounds(tournamentId: string, rounds: number) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [read, setRead] = useState<{ tournamentId: string; states: PoolRoundState[] } | null>(null);
  const [picked, setPicked] = useState<PoolRound | null>(null);
  const reads = useRef({ started: 0, painted: 0 });
  const shown = useRef(tournamentId);
  useEffect(forgetLanded, [searchParams]);
  // Before the read below.
  useEffect(() => {
    shown.current = tournamentId;
  }, [tournamentId]);

  const reload = useCallback(() => {
    if (!tournamentId || rounds < 2 || shown.current !== tournamentId) return;
    const at = ++reads.current.started;
    void apiRequest<PoolRoundState[]>(
      apiUrl,
      `/api/v1/tournaments/${tournamentId}/pool-rounds`,
    ).then((r) => {
      if (!r.ok || at < reads.current.painted) return;
      reads.current.painted = at;
      setRead({ tournamentId, states: r.data });
    });
  }, [tournamentId, rounds]);
  useEffect(() => reload(), [reload]);

  const fromAddress = roundOfAddress(searchParams.get('round'), rounds);
  if (picked !== null && picked === fromAddress) setPicked(null);
  const round = picked ?? fromAddress;
  const states = read?.tournamentId === tournamentId ? read.states : null;

  return {
    round,
    states,
    state: states?.find((state) => state.round === round) ?? null,
    choose: (next: PoolRound) => {
      setPicked(next);
      writeAddress((href) => router.replace(href, { scroll: false }), {
        round: next === 1 ? null : String(next),
      });
    },
    reload,
  };
}

export type PoolRoundsState = ReturnType<typeof usePoolRounds>;
