/**
 * The swap cue's sound and vibration (slice 3a, call 16; ruling 1287): a tone and a pattern of
 * their own, since an iPad cannot vibrate, and time-up keeps its own (`time-up.test.ts`). When the
 * cue rings is `swap-cue.test.ts`.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SWAP_PATTERN, SWAP_TONE, TIME_UP_PATTERN, swapCue, timeUpCue } from './pad-cue';

describe('the sound and the vibration (ruling 1287)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  /** A browser's sound, and each tone it was asked to play. */
  function sound() {
    const played: { hz: number; seconds: number }[] = [];
    class Context {
      currentTime = 0;
      destination = {};
      resume = () => Promise.resolve();
      createOscillator() {
        const oscillator = {
          frequency: { value: 0 },
          connect: () => undefined,
          start: () => played.push({ hz: oscillator.frequency.value, seconds: Number.NaN }),
          stop: (at: number) => {
            played.splice(-1, 1, { hz: oscillator.frequency.value, seconds: at });
          },
        };
        return oscillator;
      }
      createGain() {
        return { gain: { value: 0 }, connect: () => undefined };
      }
    }
    return { Context, played };
  }

  it('an iPad, which cannot vibrate: one tone of its own, and time-up keeps its own', async () => {
    const { Context, played } = sound();
    vi.stubGlobal('navigator', {});
    vi.stubGlobal('window', { AudioContext: Context });
    // A module of its own: the page's one sound context is made at the first sound.
    const cue = await import('./pad-cue');

    cue.swapCue();
    await Promise.resolve();
    await Promise.resolve();
    expect(played).toEqual([SWAP_TONE]);
    expect(SWAP_TONE).toEqual({ hz: 1320, seconds: 0.15 });

    cue.timeUpCue();
    await Promise.resolve();
    await Promise.resolve();
    expect(played[1]).toEqual({ hz: 880, seconds: 0.6 });
  });

  it('vibrates its own pattern where the device can; time-up keeps its own', () => {
    const vibrate = vi.fn();
    vi.stubGlobal('navigator', { vibrate });
    vi.stubGlobal('window', {});
    swapCue();
    timeUpCue();
    expect(vibrate.mock.calls).toEqual([[SWAP_PATTERN], [TIME_UP_PATTERN]]);
    expect(SWAP_PATTERN).toEqual([100, 60, 100, 60, 100]);
    expect(TIME_UP_PATTERN).toEqual([200, 100, 200]);
  });
});
