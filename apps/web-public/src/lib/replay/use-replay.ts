'use client';

import { useEffect, useRef, useState, type RefObject } from 'react';
import { beatOf, beatsOf, type Pair, type ReplayStep } from './steps';

/** What the page draws of a step. A rest keeps the last hit of its round, and its score (1966). */
export interface Shown {
  round: number;
  /** The hit that is lit; 0 for the start of a round. */
  number: number;
  red: number;
  blue: number;
  /** The rounds won so far, red's first. */
  wins: Pair;
  /** One more at each start and each jump: a score that goes back is a new count, and never slides (1814). */
  run: number;
  playing: boolean;
  /** The beat is long enough for a number to slide into its place. */
  slides: boolean;
  /** The rest that ends a series: the page draws its own result, the duels won. */
  result: boolean;
}

export interface Replay {
  playing: boolean;
  step: ReplayStep | null;
  play(): void;
  pause(): void;
  jumpTo(at: { round: number; number: number }): void;
  reset(): void;
}

/** `index` null: no replay, the page has its own result. */
interface Place {
  index: number | null;
  run: number;
  playing: boolean;
}

/** A score slides for this long: `motion-tick-up` in the shared `motion.css`. */
export const SLIDE_MS = 240;

function shownAt(steps: readonly ReplayStep[], index: number, place: Place): Shown {
  const step = steps[index]!;
  // Each round begins with a step of its own, so the step before a rest is always a hit or a start.
  const hit = step.kind === 'rest' ? steps[index - 1] : step;
  const { number, red, blue } = hit as Extract<ReplayStep, { kind: 'point' }>;
  return {
    round: step.round,
    number,
    red,
    blue,
    wins: step.wins,
    run: place.run,
    playing: place.playing,
    slides: beatOf(steps) >= SLIDE_MS,
    result: step.kind === 'rest' && index === steps.length - 1,
  };
}

const indexOf = (
  steps: readonly ReplayStep[],
  { round, number }: { round: number; number: number },
) => steps.findIndex((one) => one.kind === 'point' && one.round === round && one.number === number);

/** A timer that was late takes its delay off this step; one that slept for longer than a step does not. */
function dueAfter(since: number, length: number): number {
  const now = performance.now();
  return since + length > now ? since + length : now + length;
}

/**
 * The one timer. It is armed again at each commit, on purpose: for the time that is left (`due`), with
 * the steps of now. A hidden tab pauses, so a phone that wakes ten minutes later stands where it stopped.
 */
function useBeat(playing: boolean, due: RefObject<number>, next: () => void, pause: () => void) {
  useEffect(() => {
    if (!playing) return;
    const timer = setTimeout(next, due.current - performance.now());
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') pause();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  });
}

/**
 * The clock of a replay: it owns the place (rulings 1955, 1965).
 *
 * `onShow` is called in the press and in the timer's callback, never in an effect: the page then draws
 * the step in the same paint, and no frame holds the score of another one. Null: the replay is over.
 *
 * The races. A poll that brings the same bout in new lists loses no time (`useBeat`). `contentKey` says
 * what the bout is: another one stops the replay in the render that brings it, and `onShow` is not
 * called, because the page drops the step by the same key.
 */
export function useReplay(
  steps: readonly ReplayStep[] | null,
  contentKey: string | null,
  onShow: (shown: Shown | null) => void,
): Replay {
  const [place, setPlace] = useState<Place>({ index: null, run: 0, playing: false });
  const [key, setKey] = useState(contentKey);
  if (key !== contentKey) {
    setKey(contentKey);
    setPlace({ ...place, index: null, playing: false });
  }
  const { index, run, playing } = place;
  const last = (steps?.length ?? 0) - 1;
  /** When the step that stands ends. */
  const due = useRef(0);

  /** `since`: when this step was due. */
  const move = (to: number, more: Omit<Place, 'index'>, since = performance.now()) => {
    if (!steps) return;
    due.current = dueAfter(since, beatOf(steps) * beatsOf(steps[to]!));
    setPlace({ index: to, ...more });
    onShow(shownAt(steps, to, { index: to, ...more }));
  };
  const reset = () => {
    setPlace({ index: null, run, playing: false });
    onShow(null);
  };
  const play = () => {
    if (playing) return;
    if (index !== null && index < last) move(index, { run, playing: true });
    else move(0, { run: run + 1, playing: true });
  };
  const pause = () => {
    if (playing && index !== null) move(index, { run, playing: false });
  };
  const jumpTo = (at: { round: number; number: number }) => {
    if (!steps || index === null) return;
    const to = indexOf(steps, at);
    if (to >= 0) move(to, { run: run + 1, playing: false });
  };
  const next = () => {
    if (index !== null && index < last) move(index + 1, { run, playing: true }, due.current);
    else reset();
  };
  useBeat(playing, due, next, pause);

  const step = (index !== null && steps?.[index]) || null;
  return { playing, step, play, pause, jumpTo, reset };
}
