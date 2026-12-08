/**
 * The picker's hook on the bout's screen (slice 2b, call 7): what the official sees when the tablet
 * cannot read who is on, and what Cancel does. The pad has no React test setup: React's two hooks
 * are stood in for, and the hook's states are kept between two draws, by their order, as React
 * keeps them.
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_MATCH_FORMAT_CONFIG } from '@myclash/types';
import type { SwapAnswers } from '@myclash/types/team-swap';
import type { SwapTap } from '../lib/swap-cue';
import { db } from '../offline/db';
import { keepList } from '../offline/kept-bout';
import { queuePress } from '../offline/press-queue';
import { swapAnswersOf } from '../offline/swap-answers';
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
  // The tap's busy ref (`useAsk`, slice 5): kept between draws, as React keeps it.
  useRef: (first: unknown) => {
    const at = state.at++;
    if (!(at in state.values)) state.values[at] = { current: first };
    return state.values[at];
  },
}));

const setError = vi.fn();
const onAnswered = vi.fn();
/** The cue's numbers at the last draw (`useSwapCue` keeps them); none unless a test sets them. */
const swapTap: { current: SwapTap | null } = { current: null };
/** A new draw: the states are read again from the first, by their order. */
function newDraw(): void {
  state.at = 0;
}
/** One draw of the bout's screen: the hook as it is now. */
const usePickerNow = () => {
  newDraw();
  return useFighterPicker({
    match: TEAM_BOUT,
    syncEngine: null,
    setError,
    t: (key) => key,
    onAnswered,
    swapTap,
    openOrders: () => {
      throw new Error('the blind entry opened');
    },
    queueLoss: () => Promise.reject(new Error('a duel lost on a relay')),
  });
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
  onAnswered.mockReset();
  swapTap.current = null;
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

    await usePickerNow().askChange('red', null);

    expect(setError).toHaveBeenCalledWith('scoring.lice.hitNotSaved');
    expect(logged).toHaveBeenCalled();
    expect(usePickerNow().question).toBeNull();
    expect(await db.outbox.count()).toBe(0);
  });
});

// Slice 3a, call 17: "Swap due" at Resume. Lyon's swap is due at 0:31 (one team at a time, every
// 30 s); Anna is on, so Ben is chosen.
describe('"Swap due" at Resume, on the screen', () => {
  const pressResume = vi.fn(() =>
    queuePress({
      matchId: 'm1',
      action: 'resume',
      bout: { label: 'P1', red: 'Lyon', blue: 'Paris' },
      networkStatus: 'offline',
    }),
  );
  /** What the answers held when `onAnswered` was called: it must come after the write. */
  let seen: Promise<SwapAnswers>[] = [];

  beforeEach(async () => {
    pressResume.mockClear();
    seen = [];
    onAnswered.mockImplementation(() => seen.push(swapAnswersOf('m1')));
    swapTap.current = {
      matchFormat: {
        ...DEFAULT_MATCH_FORMAT_CONFIG,
        timeLimitsSeconds: { pool: 180, bracket: 180, finals: 180 },
        teamSwap: { count: 'seconds', every: 30, who: 'alternating' },
      },
      counters: {
        elapsedMs: 31_000,
        limitMs: 180_000,
        round: 1,
        levelSteps: 0,
        appliedStep: null,
        exchanges: 0,
        points: 0,
        survivor: null,
      },
    };
    await keepList('m1', 'lineups', [
      {
        id: 'lu-1',
        teamId: 'team-lyon',
        turn: 1,
        position: 1,
        teamSlotId: 'slot-anna',
        name: 'Anna',
        removed: false,
        occurredAt: '2026-12-02T10:00:00.000Z',
        recordedAt: '2026-12-02T10:00:00.000Z',
        voided: false,
      },
    ]);
  });

  it('opens the window, never the "Who starts?" one, with Ben chosen', async () => {
    await usePickerNow().askSwap(pressResume);

    expect(usePickerNow().question).toBeNull();
    expect(usePickerNow().swap?.lines).toEqual([]);
    expect(usePickerNow().picks).toEqual({ red: 'seat-2' });
    expect(usePickerNow().ready).toBe(true);
    expect(pressResume).not.toHaveBeenCalled();
  });

  it('"Back" writes nothing and presses nothing', async () => {
    await usePickerNow().askSwap(pressResume);

    usePickerNow().cancel();
    await usePickerNow().confirm();
    await usePickerNow().notNow();

    expect(usePickerNow().swap).toBeNull();
    expect(pressResume).not.toHaveBeenCalled();
    expect(await db.outbox.count()).toBe(0);
    expect(await swapAnswersOf('m1')).toEqual({});
    expect(onAnswered).not.toHaveBeenCalled();
  });

  it('"Swap" has the answers read again once, after it wrote them', async () => {
    await usePickerNow().askSwap(pressResume);

    await usePickerNow().confirm();

    expect(onAnswered).toHaveBeenCalledTimes(1);
    expect(await seen[0]).toEqual({ 'team-lyon:r1:s0': 1 });
    expect(pressResume).toHaveBeenCalledTimes(1);
  });

  it('"Not now" has the answers read again once, after it wrote them', async () => {
    await usePickerNow().askSwap(pressResume);

    await usePickerNow().notNow();

    expect(onAnswered).toHaveBeenCalledTimes(1);
    expect(await seen[0]).toEqual({ 'team-lyon:r1:s0': 1 });
    expect(pressResume).toHaveBeenCalledTimes(1);
    const rows = await db.outbox.orderBy('id').toArray();
    expect(rows.map((row) => row.kind ?? 'exchange')).toEqual(['press']);
  });

  it('before the screen kept any numbers nothing can be due: Resume resumes', async () => {
    swapTap.current = null;
    // T8 review Minor 3: unreachable after the first paint; if it ever fires, it leaves a trace.
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    await usePickerNow().askSwap(pressResume);

    expect(usePickerNow().swap).toBeNull();
    expect(pressResume).toHaveBeenCalledTimes(1);
    expect(logged).toHaveBeenCalledWith(
      '[pad] Resume was tapped before the swap numbers were kept: nothing asked',
    );
  });

  // T8 review Minor 6: the window is closed; "Tap it again" would point at nothing.
  it('a "Swap" the tablet cannot write says the swap was not noted, not "tap it again"', async () => {
    await usePickerNow().askSwap(pressResume);
    vi.spyOn(db, 'transaction').mockRejectedValueOnce(new Error('the store is closed'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    await usePickerNow().confirm();

    expect(setError).toHaveBeenLastCalledWith('pad.swap.notSaved');
    expect(pressResume).not.toHaveBeenCalled();
  });

  it('"Change fighter" while due carries the answer; a store that cannot read it asks with none, and says so', async () => {
    await usePickerNow().askChange('red', null);
    expect(usePickerNow().question?.occasion).toEqual({
      kind: 'change',
      corner: 'red',
      answer: { key: 'team-lyon:r1:s0', k: 1 },
    });
    usePickerNow().cancel();
    vi.spyOn(db.reads, 'get').mockRejectedValueOnce(new Error('the store is closed'));
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    await usePickerNow().askChange('red', null);

    expect(logged).toHaveBeenCalledWith(
      '[pad] the swaps due could not be read on the tablet',
      expect.any(Error),
    );
    expect(usePickerNow().question?.occasion).toEqual({ kind: 'change', corner: 'red' });
  });

  it('the clock stays busy while "Swap" writes; a second Resume does nothing', async () => {
    await usePickerNow().askSwap(pressResume);

    const confirmed = usePickerNow().confirm();
    expect(usePickerNow().pressing, 'busy from the tap').toBe(true);
    await usePickerNow().askSwap(pressResume);
    await confirmed;

    expect(usePickerNow().pressing).toBe(false);
    expect(usePickerNow().swap, 'no second window').toBeNull();
    expect(pressResume).toHaveBeenCalledTimes(1);
  });
});
