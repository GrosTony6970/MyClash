/** Does a step play its movement at this paint? Pure: `PresentationShow` keeps the memory. */
import type { PresentationStep } from '@myclash/types/presentation';

export interface StepInput {
  /** The step to draw; null: the scoreboard. */
  step: PresentationStep | null;
  /** The TV was on and up to date just before this paint: no load, no gap (ruling 1815). */
  live: boolean;
  bout: string;
}

export interface StepMemory {
  bout: string | null;
  step: PresentationStep | null;
  /** The step that this bout had before; null: none. It says what was already on the screen. */
  from: PresentationStep | null;
  motion: 'moves' | 'still';
}

export const NO_STEP: StepMemory = { bout: null, step: null, from: null, motion: 'still' };

/**
 * The memory after this paint: the same object when the step did not change.
 *
 * A step that goes up is a press, and moves. "Back" is still, and so is what a TV finds when it opens
 * or comes back after a gap.
 */
export function advanceStep(memory: StepMemory, { step, live, bout }: StepInput): StepMemory {
  if (step === memory.step && bout === memory.bout) return memory;
  const from = bout === memory.bout ? memory.step : null;
  const goesUp = step !== null && step > (from ?? 0);
  return { bout, step, from, motion: live && goesUp ? 'moves' : 'still' };
}
