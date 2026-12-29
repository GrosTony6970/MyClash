'use client';

import { useMemo, useRef } from 'react';
import { STEP_ARMS_MS } from './use-step-guard';

/**
 * The last press taken, to drop the second tap of a double (operator, 2026-12-29).
 *
 * A hit is written on the tablet in a few milliseconds and its button is live again at once: two
 * nervous taps on +2 gave four points. A Start tapped twice read as Start, then Pause.
 *
 * Only the SAME press is dropped, for `STEP_ARMS_MS` after the one that was taken: red's +2 then
 * blue's +1 are two hits, however fast. Measured on the page's clock, as `useStepGuard` does.
 */
export interface LastTap {
  /** Is this the second tap of a double? Asked before the press acts. */
  isDouble: (press: string) => boolean;
  /** The press is taken. */
  took: (press: string) => void;
  /** The press came to nothing, and the screen says "Tap it again": the next tap counts. */
  forget: () => void;
}

export function useLastTap(): LastTap {
  const last = useRef<{ press: string; at: number } | null>(null);
  return useMemo(
    () => ({
      isDouble: (press) =>
        last.current?.press === press && performance.now() - last.current.at < STEP_ARMS_MS,
      took: (press) => {
        last.current = { press, at: performance.now() };
      },
      forget: () => {
        last.current = null;
      },
    }),
    [],
  );
}
