/**
 * At most one refresh per `gapMs`, however many changes ask for one (slice 4 plan A6; review pass
 * 2, MINOR 10). A change in a quiet stretch refreshes at once; a change inside the gap waits for
 * its end, and every other change until then rides on that one refresh. The gap counts from
 * `start`: the page was just drawn, so a change in its first `gapMs` waits too.
 */
export interface RefreshThrottle {
  /** A change happened: refresh now, or once at the end of the gap. */
  poke: () => void;
  /** The page is gone: drop a refresh still waiting, and ignore every change after. */
  stop: () => void;
}

export function refreshThrottle(
  refresh: () => void,
  gapMs: number,
  now: () => number = Date.now,
): RefreshThrottle {
  let last = now();
  let waiting: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;
  const fire = () => {
    waiting = null;
    last = now();
    refresh();
  };
  return {
    poke() {
      if (stopped || waiting !== null) return;
      const wait = last + gapMs - now();
      if (wait <= 0) fire();
      else waiting = setTimeout(fire, wait);
    },
    stop() {
      stopped = true;
      if (waiting !== null) clearTimeout(waiting);
      waiting = null;
    },
  };
}
