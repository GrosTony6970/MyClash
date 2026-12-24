'use client';

import { useState } from 'react';
import type { PoolRoundState, PoolRoundTie } from '@myclash/types/tournament-format';

/**
 * The ties of a draw, line by line (S2 part 3, plan call 3): the round's first waiting tie (the
 * Pools read), then each tie a draw answers 409 `tie_at_cut` with, the picks of the lines before
 * kept. They belong to the ties the read gave: a new read (the round drawn, a result corrected)
 * drops them. The names ticked belong to the tie shown: another tie starts with none, so a name with
 * no box is never sent. A reload forgets them all: Marie picks again.
 */
export function useTiePicks(state: PoolRoundState) {
  const key = JSON.stringify(state.ties);
  const [later, setLater] = useState<{ key: string; done: string[][]; ties: PoolRoundTie[] }>();
  const [ticked, setTicked] = useState<{ tie: string; ids: string[] }>();
  const live = later?.key === key ? later : undefined;
  const ties = live?.ties ?? state.ties;
  const done = live?.done ?? [];
  const tie = JSON.stringify(ties);
  const pick = ticked?.tie === tie ? ticked.ids : [];
  /** The picks a draw sends: those of the lines before, then this tie's at its part. */
  const picks = (): string[][] | undefined => {
    if (ties.length === 0) return done.length > 0 ? done : undefined;
    const part = ties[0]!.part;
    return [...Array.from({ length: part }, (_, i) => done[i] ?? []), pick];
  };
  return {
    ties,
    pick,
    setPick: (ids: string[]) => setTicked({ tie, ids }),
    picks,
    /**
     * A draw answered with the next line's ties: the picks so far kept, a new pick begins. Null: the
     * picks no longer fit (`tie_pick_stale`), whichever line it was, so they all go.
     */
    next: (nextTies: PoolRoundTie[] | null) => {
      setLater(nextTies ? { key, done: picks() ?? [], ties: nextTies } : undefined);
      setTicked(undefined);
    },
  };
}
