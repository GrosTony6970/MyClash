'use client';

import { useCallback, useEffect, useState } from 'react';
import type { SwapAnswers } from '@myclash/types/team-swap';
import { swapAnswersOf } from '../offline/swap-answers';

/** A bout's answers as the screen holds them: the bout they are of, so another's never show. */
export interface HeldSwapAnswers {
  matchId: string;
  answers: SwapAnswers;
}

/** The hook's one read of the tablet (`swap-answers/<matchId>`). */
export async function readSwapAnswers(matchId: string): Promise<HeldSwapAnswers> {
  return { matchId, answers: await swapAnswersOf(matchId) };
}

export interface SwapAnswersRead {
  /** The bout's answers; null until the first read lands: no light before it (call 17). */
  answers: SwapAnswers | null;
  /** A writer of the answers wrote: read them again. */
  reread: () => void;
}

/**
 * The swaps answered on this tablet, for the screen (slice 3a, call 17): their ONE reader. Its
 * writers are not on the screen's path, so the screen is told: the picker calls `reread()` after
 * its Confirm and "Not now" (`onAnswered`; "Change fighter" uses the same Confirm), and "Swap
 * done" after its write. The bout's Start deletes the answers in the press row's own transaction
 * (call 13), and every press moves the pad clock's press tick (`usePadClock`): the tick is a
 * REQUIRED input, so a Start on this screen is read again. A Reset leaves the next press a Start.
 *
 * Called in `MatchView` above `useFighterPicker`: the light below it needs the rounds, which need
 * the picker. THE RACE: two reads in flight (a press, then a `reread`). Each read belongs to its
 * effect; the effect before is cancelled, so the later read wins. Dexie wins over this copy: the
 * question at Resume reads the store at the tap.
 *
 * `enabled`: both sides are teams (`bothTeams`). A Fighter's bout has no swap: it reads nothing.
 */
export function useSwapAnswers(
  matchId: string,
  pressTick: number,
  enabled: boolean,
): SwapAnswersRead {
  const [held, setHeld] = useState<HeldSwapAnswers | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    void readSwapAnswers(matchId).then(
      (read) => {
        if (!cancelled) setHeld(read);
      },
      // A store that cannot be read gives no answers, and says so: a cue is harmless (call 15);
      // a cue gone dark in silence is not. Answers kept from before a Start that deleted them
      // would leave the new life's swap dark.
      (err: unknown) => {
        console.error('[pad] the swaps answered could not be read on the tablet', err);
        if (!cancelled) setHeld({ matchId, answers: {} });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [matchId, pressTick, tick, enabled]);

  const reread = useCallback(() => setTick((n) => n + 1), []);
  return { answers: held?.matchId === matchId ? held.answers : null, reread };
}
