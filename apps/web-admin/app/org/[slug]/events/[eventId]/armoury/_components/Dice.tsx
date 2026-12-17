'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';

/** How long the dice turns before it stops on the saved face (spec: "about a second"). */
export const DICE_SPIN_MS = 1000;
/** How often a turning dice shows another number. */
export const DICE_TICK_MS = 80;

const REDUCE = '(prefers-reduced-motion: reduce)';

function subscribe(listener: () => void): () => void {
  const query = window.matchMedia(REDUCE);
  query.addEventListener('change', listener);
  return () => query.removeEventListener('change', listener);
}

/**
 * The reader asked the system for less motion. Read in script, as a timer must not start at all:
 * the CSS guards of the repo stop an animation, not a `setInterval`.
 */
export function useReducedMotion(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(REDUCE).matches,
    () => false,
  );
}

/** A face to show while the dice turns: a picture only, the saved face is the server's. */
const anyFace = (faces: number) => 1 + Math.floor(Math.random() * faces);

/**
 * One dice of the armoury (spec "An Armoury call"): it turns, showing changing numbers, then
 * stops on `value`, the face the server saved. Null: the press is out, it turns on. Under reduced
 * motion the value shows at once and no timer starts. The final face (and `label`, the weapon
 * it gave) is said once through a polite live region; the changing numbers are hidden from it.
 * A new roll is a new dice (its parent keys it): a stopped dice stays stopped.
 */
export function Dice({
  faces,
  value,
  label,
}: {
  faces: number;
  value: number | null;
  label?: string;
}) {
  const reduced = useReducedMotion();
  const [spin, setSpin] = useState(1);
  const [stopped, setStopped] = useState(false);
  useEffect(() => {
    if (reduced || stopped) return;
    const tick = setInterval(() => setSpin(anyFace(faces)), DICE_TICK_MS);
    if (value === null) return () => clearInterval(tick);
    const stop = setTimeout(() => {
      clearInterval(tick);
      setStopped(true);
    }, DICE_SPIN_MS);
    return () => {
      clearInterval(tick);
      clearTimeout(stop);
    };
  }, [reduced, stopped, faces, value]);
  const final = value !== null && (reduced || stopped);
  const shown = final ? value : reduced ? null : spin;
  return (
    <div className="flex flex-col items-center gap-3">
      <span
        aria-hidden="true"
        data-testid="dice-face"
        className={`flex h-36 w-36 items-center justify-center rounded-lg border-2 font-display text-7xl font-semibold tabular-nums ${
          final ? 'border-accent text-foreground' : 'border-border text-muted'
        }`}
      >
        {shown ?? '…'}
      </span>
      <span aria-hidden="true" className="min-h-8 text-2xl font-semibold text-foreground">
        {final ? label : null}
      </span>
      <p aria-live="polite" className="sr-only" data-testid="dice-said">
        {final ? (label ?? String(value)) : ''}
      </p>
    </div>
  );
}
