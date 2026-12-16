'use client';

import { useState } from 'react';
import type { PoolRoundState, PoolRoundTie } from '@myclash/types/tournament-format';

/**
 * The ties of a draw, line by line (S2 part 3, plan call 3): the round's first waiting tie (the
 * Pools read), then each tie a draw answers 409 `tie_at_cut` with, the picks of the lines before
 * kept. They belong to the ties the read gave: a new read (the round drawn, a result corrected)
 * drops them. A reload forgets them too: Marie picks again.
 */
export function useTiePicks(state: PoolRoundState) {
  const key = JSON.stringify(state.ties);
  const [later, setLater] = useState<{ key: string; done: string[][]; ties: PoolRoundTie[] }>();
  const [pick, setPick] = useState<string[]>([]);
  const live = later?.key === key ? later : undefined;
  const ties = live?.ties ?? state.ties;
  const done = live?.done ?? [];
  /** The picks a draw sends: those of the lines before, then this tie's at its part. */
  const picks = (): string[][] | undefined => {
    if (ties.length === 0) return done.length > 0 ? done : undefined;
    const part = ties[0]!.part;
    return [...Array.from({ length: part }, (_, i) => done[i] ?? []), pick];
  };
  return {
    ties,
    pick,
    setPick,
    picks,
    /** A draw answered with the next line's ties: the picks so far kept, a new pick begins. */
    next: (nextTies: PoolRoundTie[]) => {
      setLater({ key, done: picks() ?? [], ties: nextTies });
      setPick([]);
    },
  };
}
