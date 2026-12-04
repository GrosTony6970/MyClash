'use client';

import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import type { AfterblowMode } from '@myclash/types';
import type { ClockState } from '../components/scoreboard-clock';
import { swapCue } from '../lib/pad-cue';
import {
  NO_BEEPS,
  nextBeep,
  survivorCueOf,
  swapBoutOf,
  swapCountsOf,
  swapExchanges,
  swapLight,
  type BeepMemory,
  type SurvivorRows,
  type SwapBout,
  type SwapBoutArgs,
  type SwapLight,
  type SwapTap,
} from '../lib/swap-cue';

export interface SwapCue {
  /** What the cue reads of the bout, for the beep (`useSwapBeep`); null when no swap can be due. */
  bout: SwapBout | null;
  /** Each side's swap due at this halt (call 17). */
  light: SwapLight;
}

/**
 * The swap cue of the bout on screen (slice 3a, call 17): the bout as the cue reads it, and the
 * light. Called in `MatchView` below `usePadRounds` (it reads the series), with the answers of
 * `useSwapAnswers` and the clock's level steps: never the board's `levelApplied` (call 11).
 *
 * `tapRef`: where it keeps the numbers of each draw for the picker's taps (`SwapTap`). The picker is
 * called above the rounds, so it cannot take them as an input; it reads them at the tap. A layout
 * effect, as `MatchView`'s `pressLatest`: a tap or a key after a paint reads the numbers it showed.
 *
 * `scoring`: the rows of the bout's hits and who is on. The Exchanges of the round shown are counted
 * from them (`swapExchanges`), and survivor's sides (`survivorCueOf`, ruling 1295), once a draw, for
 * the light and the taps alike. `afterblowMode`: survivor prices each hit under it.
 */
export function useSwapCue(
  args: Omit<SwapBoutArgs, 'exchanges' | 'survivor'> &
    Parameters<typeof swapLight>[1] & {
      scoring: SurvivorRows;
      afterblowMode: AfterblowMode;
      tapRef: { current: SwapTap | null };
    },
): SwapCue {
  const { match, matchFormat, series, levelSteps, answers, scoring, afterblowMode, tapRef } = args;
  const exchanges = swapExchanges(match, series, scoring);
  // Survivor's sides, from the same rows (ruling 1295). Kept across draws on the rows it reads,
  // not on `scoring` (a new object each draw), so `bout` below holds while nothing it reads moves.
  const { activeExchanges, pendingExchanges, sentExchanges, boutHeld, lineups } = scoring;
  const survivor = useMemo(
    () =>
      survivorCueOf({
        match,
        matchFormat,
        shown: series,
        rows: { activeExchanges, pendingExchanges, sentExchanges, boutHeld, lineups },
        afterblowMode,
      }),
    [
      match,
      matchFormat,
      series,
      activeExchanges,
      pendingExchanges,
      sentExchanges,
      boutHeld,
      lineups,
      afterblowMode,
    ],
  );
  const bout = useMemo(
    () => swapBoutOf({ match, matchFormat, series, exchanges, survivor, levelSteps, answers }),
    [match, matchFormat, series, exchanges, survivor, levelSteps, answers],
  );
  const { boutStatus, clock, locked } = args;
  // A halted clock stands still: its time is its active time, as the light reads it.
  const elapsedMs = clock?.activeMs ?? 0;
  useLayoutEffect(() => {
    const counts = swapCountsOf({ match, matchFormat, series, exchanges, survivor, levelSteps });
    tapRef.current = { matchFormat, counters: { ...counts, elapsedMs } };
  }, [tapRef, match, matchFormat, series, exchanges, survivor, levelSteps, elapsedMs]);
  return { bout, light: swapLight(bout, { boutStatus, clock, locked }) };
}

/**
 * The beep of a swap due (call 16; ruling 1287), from the live time of the one component that
 * ticks, beside the time-up cue. The rule is `nextBeep`; this keeps its memory in a ref, which is
 * not drawn. It takes what `useSwapCue` read, never a rule.
 */
export function useSwapBeep(
  bout: SwapBout | null,
  clock: ClockState | null,
  elapsedMs: number,
): void {
  const memory = useRef<BeepMemory>(NO_BEEPS);
  useEffect(() => {
    const next = nextBeep(memory.current, bout, clock, elapsedMs);
    memory.current = next.memory;
    if (next.beep) swapCue();
  }, [bout, clock, elapsedMs]);
}
