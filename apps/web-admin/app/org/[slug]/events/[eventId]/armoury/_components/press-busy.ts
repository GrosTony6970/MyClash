'use client';

import { createContext, useContext } from 'react';

/**
 * A press is out (`useArmoury().busy`). Every control that sends one reads this and waits for the
 * answer: a press sent meanwhile would be dropped by the one-press guard, and a dropped press must
 * not look saved. It reaches the dialogs too (a context crosses a portal; the read-only
 * `fieldset` does not).
 */
export const PressBusy = createContext(false);

export const usePressBusy = (): boolean => useContext(PressBusy);
