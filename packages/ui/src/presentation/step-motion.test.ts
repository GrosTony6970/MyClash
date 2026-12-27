import { describe, expect, it } from 'vitest';
import { advanceStep, NO_STEP, type StepInput, type StepMemory } from './step-motion';

/** The paints of one TV, one after the other; the memory after the last one. */
const after = (...paints: Partial<StepInput>[]): StepMemory =>
  paints.reduce<StepMemory>(
    (memory, paint) => advanceStep(memory, { step: null, live: true, bout: 'final', ...paint }),
    NO_STEP,
  );

describe('advanceStep', () => {
  it('moves when the table presses "Present the Fighters" on a TV that is on', () => {
    expect(after({}, { step: 1 })).toMatchObject({ motion: 'moves', from: null });
  });

  it('moves when the step goes up, by one or by more', () => {
    expect(after({ step: 1 }, { step: 2 })).toMatchObject({ motion: 'moves', from: 1 });
    expect(after({ step: 1 }, { step: 4 })).toMatchObject({ motion: 'moves', from: 1 });
  });

  it('is still on the first paint of a TV that opens or is loaded again', () => {
    expect(after({ step: 2, live: false }).motion).toBe('still');
  });

  // The piste's TV leaves its waiting card for the final: for the hall it is the start.
  it('moves on the first paint of a scoreboard that takes a live screen', () => {
    expect(after({ step: 1, live: true })).toMatchObject({ motion: 'moves', from: null });
  });

  it('is still on Back, and moves again on the next press', () => {
    expect(after({ step: 3 }, { step: 2 }).motion).toBe('still');
    expect(after({ step: 3 }, { step: 2 }, { step: 3 }).motion).toBe('moves');
  });

  it('is still after a gap, also when the step went up meanwhile', () => {
    expect(after({ step: 1 }, { step: 3, live: false }).motion).toBe('still');
  });

  it('is still on another bout that arrives with a step after a gap, and moves without one', () => {
    expect(after({ step: 4 }, { step: 1, bout: 'bronze', live: false }).motion).toBe('still');
    // From nothing: what the other bout had on the screen is not where this one comes from.
    expect(after({ step: 4 }, { step: 1, bout: 'bronze' })).toMatchObject({
      motion: 'moves',
      from: null,
    });
  });

  it('keeps its answer until the step changes, as the same object', () => {
    const memory = after({}, { step: 1 });
    expect(advanceStep(memory, { step: 1, live: false, bout: 'final' })).toBe(memory);
  });

  it('is still when the presentation ends', () => {
    expect(after({ step: 2 }, { step: null }).motion).toBe('still');
  });
});
