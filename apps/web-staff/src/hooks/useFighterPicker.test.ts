/**
 * The picker's hook on the bout's screen (slice 2b, call 7): what the official sees when the tablet
 * cannot read who is on, and what Cancel does. The pad has no React test setup: React's two hooks
 * are stood in for, and the hook's states are kept between two draws, by their order, as React
 * keeps them.
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../offline/db';
import { queuePress } from '../offline/press-queue';
import { useFighterPicker } from './useFighterPicker';
import { START, TEAM_BOUT } from './who-starts.fixtures';

const state: { values: unknown[]; at: number } = { values: [], at: 0 };
vi.mock('react', () => ({
  useState: (first: unknown) => {
    const at = state.at++;
    if (!(at in state.values)) state.values[at] = first;
    const set = (next: unknown) => {
      const now = state.values[at];
      state.values[at] =
        typeof next === 'function' ? (next as (was: unknown) => unknown)(now) : next;
    };
    return [state.values[at], set];
  },
  useCallback: (fn: unknown) => fn,
}));

const setError = vi.fn();
/** A new draw: the states are read again from the first, by their order. */
function newDraw(): void {
  state.at = 0;
}
/** One draw of the bout's screen: the hook as it is now. */
const usePickerNow = () => {
  newDraw();
  return useFighterPicker({ match: TEAM_BOUT, syncEngine: null, setError, t: (key) => key });
};
const pressStart = vi.fn(() =>
  queuePress({
    matchId: 'm1',
    action: 'start',
    bout: { label: 'P1', red: 'Lyon', blue: 'Paris' },
    networkStatus: 'offline',
  }),
);

beforeEach(async () => {
  state.values = [];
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

  // Closing C Minor 3: Confirm closes the dialog at the tap; the line-ups and the Start are
  // written after. A second Start in that window asked nothing and wrote a second Start, which the
  // server refused, and the held press held the bout.
  it('the Start stays busy from Confirm until the press is written; a second Start does nothing', async () => {
    await usePickerNow().ask(START, pressStart);
    expect(usePickerNow().ready).toBe(true);
    expect(usePickerNow().pressing).toBe(false);

    const confirmed = usePickerNow().confirm();
    expect(usePickerNow().pressing, 'busy from the tap').toBe(true);
    await usePickerNow().ask(START, pressStart);
    await confirmed;

    expect(usePickerNow().pressing, 'free once the Start is written').toBe(false);
    expect(usePickerNow().question).toBeNull();
    expect(pressStart).toHaveBeenCalledTimes(1);
    const rows = await db.outbox.orderBy('id').toArray();
    expect(rows.map((row) => row.kind ?? 'exchange')).toEqual(['lineup', 'lineup', 'press']);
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
