/**
 * The answers' one reader on the bout's screen (slice 3a, call 17; T7 review Minor 3 and 4): a
 * Fighter's bout reads nothing, and a store that cannot be read leaves the cue on and says so. The
 * pad has no React test setup: React's three hooks are stood in for, as `useFighterPicker.test.ts`
 * does; the effect runs at each draw.
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../offline/db';
import { answerSwap } from '../offline/swap-answers';
import { useSwapAnswers } from './useSwapAnswers';

const state: { values: unknown[]; at: number } = { values: [], at: 0 };
vi.mock('react', () => ({
  useState: (first: unknown) => {
    const at = state.at++;
    // A read that lands after its test sets that test's states, never the next one's.
    const values = state.values;
    if (!(at in values)) values[at] = first;
    const set = (next: unknown) => {
      values[at] =
        typeof next === 'function' ? (next as (was: unknown) => unknown)(values[at]) : next;
    };
    return [values[at], set];
  },
  useCallback: (fn: unknown) => fn,
  useEffect: (effect: () => void) => effect(),
}));

/** A new draw: the states are read again from the first, by their order. */
function newDraw(): void {
  state.at = 0;
}
/** One draw of the screen: the hook as it is now. */
const useScreenNow = (enabled: boolean) => {
  newDraw();
  return useSwapAnswers('m1', 0, enabled);
};
/** The answers the hook holds, without drawing again (a draw reads again). */
const held = () => state.values[0];

beforeEach(async () => {
  state.values = [];
  await db.reads.clear();
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('the answers on the screen', () => {
  it('a team bout reads them from the tablet', async () => {
    await answerSwap('m1', [{ key: 'team-lyon:r1:s0', k: 1 }]);

    expect(useScreenNow(true).answers, 'no light before the first read lands').toBeNull();
    await vi.waitFor(() => expect(held()).not.toBeNull());

    expect(useScreenNow(true).answers).toEqual({ 'team-lyon:r1:s0': 1 });
  });

  it("a Fighter's bout reads nothing", async () => {
    const get = vi.spyOn(db.reads, 'get');

    useScreenNow(false);
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(get).not.toHaveBeenCalled();
    expect(useScreenNow(false).answers).toBeNull();
  });

  it('a store that cannot be read gives no answers, and says so: the cue stays on', async () => {
    vi.spyOn(db.reads, 'get').mockRejectedValueOnce(new Error('the store is closed'));
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    useScreenNow(true);
    await vi.waitFor(() => expect(held()).not.toBeNull());

    expect(held()).toEqual({ matchId: 'm1', answers: {} });
    expect(logged).toHaveBeenCalledWith(
      '[pad] the swaps answered could not be read on the tablet',
      expect.any(Error),
    );
  });

  // A Start deleted the answers, and the read after it failed: answers kept from before the Start
  // would leave the new life's swap dark. None is harmless (call 15).
  it('a failed read after a good one gives no answers: the cue cannot go dark', async () => {
    await answerSwap('m1', [{ key: 'team-lyon:r1:s0', k: 1 }]);
    useScreenNow(true);
    await vi.waitFor(() => expect(held()).not.toBeNull());
    vi.spyOn(db.reads, 'get').mockRejectedValueOnce(new Error('the store is closed'));
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    useScreenNow(true);
    await vi.waitFor(() => expect(logged).toHaveBeenCalled());

    expect(held()).toEqual({ matchId: 'm1', answers: {} });
  });
});
