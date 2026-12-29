'use client';

import { useEffect, useState } from 'react';
import { clockShouldTick, type ClockState } from '../components/scoreboard-clock';

/**
 * The time now, drawn again while the bout's clock is alive: running, and halted too, so that the
 * wall-clock TOTAL TIME keeps flowing through pauses (the big clock is constant then:
 * `elapsedActiveMs`). Frozen when idle or ended.
 */
export function useClockNow(status: ClockState['status']): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!clockShouldTick(status)) return;
    const id = setInterval(() => setNow(Date.now()), 50);
    return () => clearInterval(id);
  }, [status]);
  return now;
}
