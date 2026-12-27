'use client';

import type { PresentationStep } from '@myclash/types/presentation';
import { useState } from 'react';
import { advanceScreen, NOTHING_DRAWN, shownStepOf } from '../utils/shown-step';
import type { UseLiveMatchResult } from './useLiveMatch';

/**
 * The step of the presentation that a TV draws now, and whether what arrives may move. The rules are
 * in `utils/shown-step.ts`. The memory is adjusted during render, as the motion hooks do it.
 *
 * A read of the bout that fails in passing leaves the step on the screen, in front of the hall. One
 * that is refused ends it: the public may not see this bout any more. And a failed read holds the step of
 * its own bout only: the piste's TV went on to `matchId`, which may be in play, while `match` is still the
 * bout before. So does a clock that runs, also
 * when it is heard beside a failed read.
 */
export function useShownStep({
  matchId,
  live: { match, newestClock, loadError, freshness },
  joinsLive,
}: {
  matchId: string;
  live: Pick<UseLiveMatchResult, 'match' | 'newestClock' | 'loadError' | 'freshness'>;
  joinsLive: boolean;
}): { step: PresentationStep | null; live: boolean } {
  const [memory, setMemory] = useState(NOTHING_DRAWN);
  const next = advanceScreen(memory, { match, stale: freshness.kind === 'stale', joinsLive });
  if (next !== memory) setMemory(next);
  const held = !loadError || (!loadError.refused && match?.id === matchId);
  const seen = match && held;
  return {
    step: seen ? shownStepOf(match, newestClock?.status ?? 'idle') : null,
    live: next.live,
  };
}
