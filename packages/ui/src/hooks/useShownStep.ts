'use client';

import type { PresentationStep } from '@myclash/types/presentation';
import { useState } from 'react';
import type { ClockSnapshot, DisplayMatch } from '../types/match-events';
import { advanceScreen, NOTHING_DRAWN, shownStepOf } from '../utils/shown-step';
import type { Freshness } from './realtime-freshness';

/**
 * The step of the presentation that a TV draws now, and whether what arrives may move. The rules are
 * in `utils/shown-step.ts`. The memory is adjusted during render, as the motion hooks do it.
 */
export function useShownStep({
  match,
  clockStatus,
  freshness,
  joinsLive,
}: {
  match: DisplayMatch | null;
  clockStatus: ClockSnapshot['status'];
  freshness: Freshness;
  joinsLive: boolean;
}): { step: PresentationStep | null; live: boolean } {
  const [memory, setMemory] = useState(NOTHING_DRAWN);
  const next = advanceScreen(memory, { match, stale: freshness.kind === 'stale', joinsLive });
  if (next !== memory) setMemory(next);
  return { step: match && shownStepOf(match, clockStatus), live: next.live };
}
