'use client';

import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import type { ClockState } from '../components/scoreboard-clock';
import { swapCue } from '../lib/pad-cue';
import {
  NO_BEEPS,
  nextBeep,
  swapBoutOf,
  swapCountsOf,
  swapLight,
  type BeepMemory,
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
 */
export function useSwapCue(
  args: SwapBoutArgs & Parameters<typeof swapLight>[1] & { tapRef: { current: SwapTap | null } },
): SwapCue {
  const { match, matchFormat, series, levelSteps, answers, tapRef } = args;
  const bout = useMemo(
    () => swapBoutOf({ match, matchFormat, series, levelSteps, answers }),
    [match, matchFormat, series, levelSteps, answers],
  );
  const { boutStatus, clock, locked } = args;
  // A halted clock stands still: its time is its active time, as the light reads it.
  const elapsedMs = clock?.activeMs ?? 0;
  useLayoutEffect(() => {
    const counts = swapCountsOf({ match, matchFormat, series, levelSteps });
    tapRef.current = { matchFormat, counters: { ...counts, elapsedMs } };
  }, [tapRef, match, matchFormat, series, levelSteps, elapsedMs]);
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
