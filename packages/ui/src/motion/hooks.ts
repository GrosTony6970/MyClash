'use client';

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from 'react';
import { advanceArrivals, settleArrivals, startArrivals, type ArrivalInput } from './arrivals';
import type { GlideInput } from './glide';
import { NO_PAINT, paintGlide } from './glide-paint';
import { ENTER_MS, LEAVE_MS, TICK_MS } from './lengths';
import { onLessMotionChange, wantsLessMotion } from './less-motion';
import { advanceLinger, dropLeaving, type Lingering } from './linger';
import { advanceTick, settleTick, startTick, type TickInput, type TickMemory } from './tick';

/**
 * The React half of the motion helpers; the rules are in the pure modules beside this file.
 *
 * Each memory is state that is adjusted during render (React's pattern for "a value from the last
 * paint"), so the paint that shows a change also carries its movement. It loops unless the
 * `advance` function returns the same object when nothing changed.
 */

/**
 * Ends the movement of a beat after its length. Without it the class would stay, and a panel that
 * is hidden and shown again would play it a second time. A part that goes away takes its timer along.
 */
function useSettle<M>(
  beat: number,
  lengthMs: number,
  setMemory: Dispatch<SetStateAction<M>>,
  settle: (memory: M, beat: number) => M,
): void {
  useEffect(() => {
    if (beat === 0) return undefined;
    const timer = setTimeout(() => setMemory((memory) => settle(memory, beat)), lengthMs);
    return () => clearTimeout(timer);
  }, [beat, lengthMs, setMemory, settle]);
}

/** Does this number tick at this paint, which way, and from what? */
export function useTick(input: TickInput): TickMemory {
  const [memory, setMemory] = useState(() => startTick(input));
  const next = advanceTick(memory, input);
  if (next !== memory) setMemory(next);
  useSettle(next.beat, TICK_MS, setMemory, settleTick);
  return next;
}

/** The ids that are entering. `lengthMs` is the length of the entrance that the caller plays. */
export function useArrivals(input: ArrivalInput, lengthMs = ENTER_MS): ReadonlySet<string> {
  const [memory, setMemory] = useState(() => startArrivals(input));
  const next = advanceArrivals(memory, input);
  if (next !== memory) setMemory(next);
  useSettle(next.beat, lengthMs, setMemory, settleArrivals);
  return next.fresh;
}

/**
 * Glides each child of `container` to its new place when `order` changes. A child carries
 * `data-glide-id`, once per id. Nothing moves under "less motion", in a hidden browser tab, in a
 * box that is not displayed, or where the browser has no `element.animate`.
 *
 * The container needs a box of its own: one with `display: contents` counts as not displayed, and
 * nothing in it ever glides. Call the hook in the part that holds the list, not in a page around it:
 * it reads the layout at each commit of the part that calls it.
 *
 * A `<tr>` glides too: seen on 2026-12-26 in Chromium 161, Firefox 162 and Playwright's WebKit 27.2.
 * Give its table separate borders, on the cells: a collapsed border does not follow the row.
 */
export function useGlide(
  container: RefObject<HTMLElement | null>,
  order: readonly string[],
  options: Pick<GlideInput, 'armed' | 'onSetChange'>,
): void {
  const last = useRef(NO_PAINT);
  // After every commit, on purpose: a commit with the same order can move the places too.
  useLayoutEffect(() => {
    last.current = paintGlide(container.current, last.current, order, options);
  });
}

/**
 * The items, plus those that have just left, marked `leaving` for the length of the exit. Nobody
 * lingers beside a new card: one that is replaced is gone at that same paint (ruling 1820). Under
 * "less motion" nobody lingers at all.
 *
 * The contract: an item keeps its identity (`===`) between two renders of the same data. Hand over
 * the list as the read gave it, or build it in a `useMemo`. A caller that builds new objects at each
 * render makes this hook set state at each render, and React stops with "Too many re-renders".
 */
export function useLinger<T>(
  items: readonly T[],
  idOf: (item: T) => string,
  armed: boolean,
): readonly Lingering<T>[] {
  const lessMotion = useSyncExternalStore(onLessMotionChange, wantsLessMotion, () => false);
  // Not armed, the memory keeps nobody, and the paint where it is armed again is still.
  const input = { items, idOf, armed: armed && !lessMotion };
  const [memory, setMemory] = useState(() => advanceLinger(null, input));
  const next = advanceLinger(memory, input);
  if (next !== memory) setMemory(next);
  useSettle(next.beat, LEAVE_MS, setMemory, dropLeaving);
  return next.shown;
}
