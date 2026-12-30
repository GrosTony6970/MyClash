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

/** Two taps of one finger, this close on the screen (px), are a double tap. */
const SAME_PLACE_PX = 40;

/**
 * The same delay for the screen under a drawer that closes itself once its entry is kept: the second
 * tap of a double tap would land on whatever the drawer covered, a hit button of the other side for
 * one. Only the next tap, at the SAME PLACE, is one: a protest, an undo or a change of fighter right after a
 * card is a tap of its own, and counts. `arm` as the entry is kept; `stop` is the `onClickCapture` of
 * the element that holds the screen and the drawer.
 */
export function useDoubleTapAfterEntry() {
  const last = useRef({ x: 0, y: 0 });
  const kept = useRef<{ at: number; x: number; y: number } | null>(null);
  return {
    arm: () => {
      kept.current = { at: performance.now(), ...last.current };
    },
    stop: (event: MouseEvent) => {
      const { clientX: x, clientY: y } = event;
      const entry = kept.current;
      const again =
        entry !== null &&
        performance.now() - entry.at < STEP_ARMS_MS &&
        Math.hypot(x - entry.x, y - entry.y) < SAME_PLACE_PX;
      if (again) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      // A tap elsewhere ends it: the same button pressed again after that is meant.
      kept.current = null;
      last.current = { x, y };
    },
  };
}
