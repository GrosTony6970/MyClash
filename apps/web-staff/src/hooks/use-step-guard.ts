'use client';

import { useLayoutEffect, useRef, type KeyboardEvent, type MouseEvent } from 'react';

/**
 * A step's buttons ignore a tap this soon after the step appears (T11 review M-1, the controller's
 * call; fix-wave 1 M3): the next step draws its own buttons at the same places, so a double tap, a
 * repeated key or a second Enter on one step's button would act on the next step's.
 */
export const STEP_ARMS_MS = 500;

/**
 * The guard of one step's buttons, armed as they mount (`BlindOrderDialog` keys its footer by
 * step, so each step arms them again), and again each time `step` changes for buttons that stay
 * (`PresentationControl`: a button drawn again would lose the focus). `guarded(act)` gives a
 * button's handlers: a tap too soon is cancelled, a Confirm's submit included (`act` null: the form's
 * submit is the action).
 *
 * Measured on the page's clock (`performance.now()`), which never goes back: the time of day can
 * (a clock correction), and would keep the button dead for the size of the jump. A held key's
 * repeats are no tap: a held Enter would otherwise reach the next step's button once it is armed
 * (fix-wave 1 M4).
 */
export function useStepGuard(step?: unknown) {
  const shownAt = useRef(0);
  useLayoutEffect(() => {
    shownAt.current = performance.now();
  }, [step]);
  return (act: (() => unknown) | null) => ({
    onClick: (event: MouseEvent) => {
      if (performance.now() - shownAt.current < STEP_ARMS_MS) event.preventDefault();
      else if (act) void act();
    },
    onKeyDown: (event: KeyboardEvent) => {
      if (event.repeat) event.preventDefault();
    },
  });
}
