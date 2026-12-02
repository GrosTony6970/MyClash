/**
 * The picker's hook on the bout's screen (slice 2b, call 7): what the official sees when the tablet
 * cannot read who is on, and what Cancel does. The pad has no React test setup: React's two hooks
 * are stood in for, and the hook's one state is kept between two draws, as React keeps it.
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../offline/db';
import { queuePress } from '../offline/press-queue';
import { useFighterPicker } from './useFighterPicker';
import { START, TEAM_BOUT } from './who-starts.fixtures';

const state: { held: boolean; value?: unknown } = { held: false };
vi.mock('react', () => ({
  useState: (first: unknown) => {
    if (!state.held) Object.assign(state, { held: true, value: first });
    const set = (next: unknown) => {
      state.value =
        typeof next === 'function' ? (next as (now: unknown) => unknown)(state.value) : next;
    };
    return [state.value, set];
  },
  useCallback: (fn: unknown) => fn,
}));

const setError = vi.fn();
/** One draw of the bout's screen: the hook as it is now. */
const usePickerNow = () =>
  useFighterPicker({ match: TEAM_BOUT, syncEngine: null, setError, t: (key) => key });
const pressStart = vi.fn(() =>
  queuePress({
    matchId: 'm1',
    action: 'start',
    bout: { label: 'P1', red: 'Lyon', blue: 'Paris' },
    networkStatus: 'offline',
  }),
);

beforeEach(async () => {
  state.held = false;
  setError.mockClear();
  pressStart.mockClear();
  await Promise.all([db.outbox.clear(), db.reads.clear()]);
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('the Start of a team bout, on the screen', () => {
  // T5 review Minor 1: the read threw out of a `void` call, and the Start did nothing in silence.
  it('a tablet that cannot read who is on says "not saved" and presses nothing', async () => {
    vi.spyOn(db, 'transaction').mockRejectedValueOnce(new Error('the store is closed'));
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    await usePickerNow().ask(START, pressStart);

    expect(setError).toHaveBeenCalledWith('scoring.lice.hitNotSaved');
    expect(logged).toHaveBeenCalled();
    expect(usePickerNow().question).toBeNull();
    expect(pressStart).not.toHaveBeenCalled();
    expect(await db.outbox.count()).toBe(0);
  });

  it('Cancel drops the question: nothing is written and the Start is never pressed', async () => {
    await usePickerNow().ask(START, pressStart);
    expect(usePickerNow().question).not.toBeNull();

    usePickerNow().cancel();
    await usePickerNow().confirm();

    expect(usePickerNow().question).toBeNull();
    expect(pressStart).not.toHaveBeenCalled();
    expect(await db.outbox.count()).toBe(0);
  });
});

describe('"Change fighter" at a halt, on the screen', () => {
  // T6 review Minor 2: the tap read who is on with no catch; a store fault said nothing.
  it('a tablet that cannot read who is on says "not saved" and opens nothing', async () => {
    vi.spyOn(db, 'transaction').mockRejectedValueOnce(new Error('the store is closed'));
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    await usePickerNow().askChange('red');

    expect(setError).toHaveBeenCalledWith('scoring.lice.hitNotSaved');
    expect(logged).toHaveBeenCalled();
    expect(usePickerNow().question).toBeNull();
    expect(await db.outbox.count()).toBe(0);
  });
});
