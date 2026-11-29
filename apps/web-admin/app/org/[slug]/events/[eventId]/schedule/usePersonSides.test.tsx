import { act, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/i18n/I18nProvider';
import {
  loadBootstrap,
  loadRefereeConflictInputs,
  loadScheduleAndProgramme,
  type RefereeConflictInputsResult,
} from './schedule-reads';
import type { ScheduleMatch } from './schedule-types';
import { useScheduleData } from './useScheduleData';
import { usePersonSides, type PersonSides } from './usePersonSides';

/**
 * The board's person list goes stale while the board is open (ruling 1138): a bracket bout gets
 * its winner, a late Registration or a new team appears, a roster changes on the Teams screen. No
 * realtime event carries a roster. So the list is read again when the bouts name a side it does
 * not hold (once per side), and on the 30 s fallback poll. The last REQUEST wins; a failed
 * re-read keeps the last good list.
 */

vi.mock('./schedule-reads', () => ({
  loadBootstrap: vi.fn(),
  loadRefereeConflictInputs: vi.fn(),
  loadScheduleAndProgramme: vi.fn(),
}));
vi.mock('./useRefereeCrewConflicts', () => ({ useRefereeCrewConflicts: () => ({ result: null }) }));
/** The realtime hook's latest callbacks: the test plays the channel and the poll. */
const channel = vi.hoisted(() => ({ onEvent: () => {}, onFallbackPoll: () => {} }));
vi.mock('@/lib/supabase-browser', () => ({
  useRealtimeWithFallback: (opts: { onEvent: () => void; onFallbackPoll: () => void }) => {
    channel.onEvent = opts.onEvent;
    channel.onFallbackPoll = opts.onFallbackPoll;
  },
}));

const DEBOUNCE_MS = 1500;
const RULES = {
  ownPool: true,
  ownPoolSpan: true,
  twoRoles: true,
  attendWorkshop: true,
  restSlots: 1,
  maxBoutsPerDay: 0,
};

/** A good answer naming `sideIds`, each with one Person of the Event. */
function listOf(
  sideIds: string[],
  over: Partial<Extract<RefereeConflictInputsResult, { ok: true }>> = {},
): RefereeConflictInputsResult {
  return {
    ok: true,
    assignments: [],
    registrations: [],
    teamMembers: [],
    sides: sideIds.map((sideId) => ({
      sideId,
      people: [{ personId: `p-${sideId}`, personName: sideId }],
    })),
    rules: RULES,
    ...over,
  };
}

const sides = (result: RefereeConflictInputsResult | null) =>
  result?.ok ? result.sides.map((s) => s.sideId) : null;

/** A promise the test settles by hand, to land two answers in the order it wants. */
function deferred() {
  let settle: (value: RefereeConflictInputsResult) => void = () => {};
  const promise = new Promise<RefereeConflictInputsResult>((resolve) => {
    settle = resolve;
  });
  return { promise, settle };
}

const reads = () => vi.mocked(loadRefereeConflictInputs).mock.calls.length;

let root: Root;

async function wait(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  vi.mocked(loadRefereeConflictInputs).mockReset();
  vi.mocked(loadBootstrap).mockReset();
  vi.mocked(loadScheduleAndProgramme).mockReset();
  root = createRoot(document.createElement('div'));
});

afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
});

describe('usePersonSides', () => {
  let hook: PersonSides;

  function Probe({ matches }: { matches: Array<Pick<ScheduleMatch, 'redSideId' | 'blueSideId'>> }) {
    const value = usePersonSides({ apiUrl: 'http://api.test', eventId: 'ev1', matches });
    useEffect(() => {
      hook = value;
    });
    return null;
  }

  async function show(matches: Array<[string | null, string | null]>) {
    act(() =>
      root.render(
        <Probe matches={matches.map(([redSideId, blueSideId]) => ({ redSideId, blueSideId }))} />,
      ),
    );
    await wait(0);
  }

  it('reads the list once on open, and holds nothing while that read is out', async () => {
    const first = deferred();
    vi.mocked(loadRefereeConflictInputs).mockReturnValueOnce(first.promise);
    await show([['reg-a', 'reg-b']]);
    expect(hook.inputs).toBeNull();

    await act(async () => first.settle(listOf(['reg-a', 'reg-b'])));
    expect(sides(hook.inputs)).toEqual(['reg-a', 'reg-b']);
    await wait(DEBOUNCE_MS * 2);
    expect(reads()).toBe(1);
  });

  it('reads again once for a side the list does not name, after the debounce', async () => {
    vi.mocked(loadRefereeConflictInputs).mockResolvedValue(listOf(['reg-a', 'reg-b']));
    await show([['reg-a', 'reg-b']]);

    // The winner of a bracket bout fills its blue side.
    await show([['reg-a', 'reg-new']]);
    await wait(DEBOUNCE_MS - 1);
    expect(reads()).toBe(1);
    await wait(1);
    expect(reads()).toBe(2);

    // Still not named by a read that started after it appeared: no loop. The poll tries again.
    await wait(DEBOUNCE_MS * 3);
    await show([['reg-a', 'reg-new']]);
    await wait(DEBOUNCE_MS * 2);
    expect(reads()).toBe(2);

    // Another new side asks once more.
    await show([
      ['reg-a', 'reg-new'],
      ['team-late', null],
    ]);
    await wait(DEBOUNCE_MS);
    expect(reads()).toBe(3);
  });

  /** A drag or a 30 s re-read brings a new `matches` with the same new side: the read keeps its time. */
  it('does not push the re-read back when the bouts change again with no new side', async () => {
    vi.mocked(loadRefereeConflictInputs).mockResolvedValue(listOf(['reg-a', 'reg-b']));
    await show([['reg-a', 'reg-b']]);

    await show([['reg-a', 'reg-new']]);
    await wait(DEBOUNCE_MS / 2);
    await show([['reg-a', 'reg-new']]);
    await wait(DEBOUNCE_MS / 2);
    expect(reads()).toBe(2);
  });

  it('asks nothing for a side the list names, an empty team included', async () => {
    vi.mocked(loadRefereeConflictInputs).mockResolvedValue(
      listOf(['reg-a'], {
        sides: [
          { sideId: 'reg-a', people: [] },
          { sideId: 'team-e', people: [] },
        ],
      }),
    );
    await show([
      ['reg-a', 'team-e'],
      [null, null],
    ]);
    await wait(DEBOUNCE_MS * 2);
    expect(reads()).toBe(1);
  });

  it('reads again at once on the poll, with nothing new on the board', async () => {
    vi.mocked(loadRefereeConflictInputs)
      .mockResolvedValueOnce(listOf(['reg-a']))
      .mockResolvedValueOnce(listOf(['reg-a', 'reg-b']));
    await show([['reg-a', null]]);

    await act(async () => hook.reread());
    expect(reads()).toBe(2);
    await wait(0);
    expect(sides(hook.inputs)).toEqual(['reg-a', 'reg-b']);
  });

  it('drops an older answer that lands after a newer one', async () => {
    const older = deferred();
    const newer = deferred();
    vi.mocked(loadRefereeConflictInputs)
      .mockResolvedValueOnce(listOf(['reg-a']))
      .mockReturnValueOnce(older.promise)
      .mockReturnValueOnce(newer.promise);
    await show([['reg-a', null]]);

    await act(async () => hook.reread());
    await act(async () => hook.reread());
    await act(async () => newer.settle(listOf(['reg-a', 'reg-new'])));
    await act(async () => older.settle(listOf(['reg-a', 'reg-old'])));
    expect(sides(hook.inputs)).toEqual(['reg-a', 'reg-new']);
  });

  it('keeps the last good list when a re-read fails', async () => {
    vi.mocked(loadRefereeConflictInputs)
      .mockResolvedValueOnce(listOf(['reg-a']))
      .mockResolvedValueOnce({ ok: false, failure: { kind: 'network' } } as never)
      .mockResolvedValueOnce({ ok: false, failure: null });
    await show([['reg-a', null]]);

    await act(async () => hook.reread());
    await wait(0);
    expect(sides(hook.inputs)).toEqual(['reg-a']);
    await act(async () => hook.reread());
    await wait(0);
    expect(sides(hook.inputs)).toEqual(['reg-a']);
  });

  it('holds the refusal while no list has ever loaded, until one does', async () => {
    vi.mocked(loadRefereeConflictInputs)
      .mockResolvedValueOnce({ ok: false, failure: null })
      .mockResolvedValueOnce(listOf(['reg-a']));
    await show([['reg-a', null]]);
    expect(hook.inputs).toEqual({ ok: false, failure: null });

    await act(async () => hook.reread());
    await wait(0);
    expect(sides(hook.inputs)).toEqual(['reg-a']);
  });
});

describe('the board and its person list', () => {
  type Board = ReturnType<typeof useScheduleData>;
  let board: Board;

  function BoardProbe() {
    const value = useScheduleData({
      eventId: 'ev1',
      apiUrl: 'http://api.test',
      isBusy: () => false,
    });
    useEffect(() => {
      board = value;
    });
    return null;
  }

  function bout(over: Partial<ScheduleMatch> & { id: string }): ScheduleMatch {
    return {
      matchNumberLabel: over.id,
      roundCode: over.id,
      status: 'scheduled',
      liceId: 'lice-1',
      scheduledAt: '2026-06-13T13:00:00Z',
      startedAt: null,
      endedAt: null,
      redFighterName: null,
      blueFighterName: null,
      redSideId: `reg-red-${over.id}`,
      blueSideId: `reg-blue-${over.id}`,
      tournamentName: 'Longsword',
      tournamentColor: null,
      durationMinutes: 5,
      plannedDurationOverrideMinutes: null,
      phaseType: 'bracket',
      poolId: null,
      poolName: null,
      phaseId: 'ph-longsword',
      tournamentId: 't-longsword',
      outcome: null,
      poolRestMinutes: null,
      ...over,
    };
  }

  // Denis referees bout B. Bout A, at the same minute on another piste, waits for its blue side.
  const B = bout({ id: 'B', liceId: 'lice-2', scheduledAt: '2026-06-13T13:02:00Z' });
  const placeholder = bout({ id: 'A', redSideId: 'reg-ann', blueSideId: null });
  const filled = { ...placeholder, blueSideId: 'reg-denis' };
  const duty = {
    scopeType: 'match' as const,
    matchId: 'B',
    poolId: null,
    personId: 'gp-denis',
    personName: 'Denis',
    role: 'declarant',
    confirmedReasons: [],
  };
  const known = ['reg-ann', 'reg-red-B', 'reg-blue-B'];

  async function openBoard(matches: ScheduleMatch[]) {
    vi.mocked(loadBootstrap).mockResolvedValue({
      ok: true,
      data: {
        lices: [],
        matches,
        timezone: 'Europe/Paris',
        days: [],
        programmeBlocks: [],
        poolBars: [],
      },
    } as never);
    act(() =>
      root.render(
        <I18nProvider locale="en">
          <BoardProbe />
        </I18nProvider>,
      ),
    );
    await wait(0);
  }

  /**
   * The referee half keeps its Global Person lists, refreshed by the same re-read: Denis wins
   * his way into bout A while he referees B at the same minute, and the board says so without a
   * reload. Matched by Global Person (`gp-denis`), never through the sides' Person ids.
   */
  it('the referee half sees a newly filled bracket side, matched by Global Person', async () => {
    vi.mocked(loadRefereeConflictInputs)
      .mockResolvedValueOnce(listOf(known, { assignments: [duty] }))
      .mockResolvedValueOnce(
        listOf([...known, 'reg-denis'], {
          assignments: [duty],
          registrations: [
            { registrationId: 'reg-denis', personId: 'gp-denis', personName: 'Denis' },
          ],
        }),
      );
    await openBoard([placeholder, B]);
    expect(board.refereeConflicts).toEqual([]);

    vi.mocked(loadScheduleAndProgramme).mockResolvedValueOnce({
      ok: true,
      matches: [filled, B],
      programmeBlocks: [],
      poolBars: [],
    } as never);
    await act(async () => board.refetchScheduleAndBlocks());
    // The bouts name a side the list does not: until the re-read lands, nobody is seen on it.
    expect(board.refereeConflicts).toEqual([]);

    await wait(DEBOUNCE_MS);
    expect(reads()).toBe(2);
    expect(board.refereeConflicts.map((row) => row.reasons.map((r) => r.code))).toEqual([
      ['fights_overlap'],
    ]);
  });

  /** A roster edit makes no new side: only the board's 30 s fallback poll can see it. */
  it("re-reads the list on the board's fallback poll", async () => {
    vi.mocked(loadRefereeConflictInputs).mockResolvedValue(listOf(known));
    vi.mocked(loadScheduleAndProgramme).mockResolvedValue({
      ok: true,
      matches: [placeholder, B],
      programmeBlocks: [],
      poolBars: [],
    } as never);
    await openBoard([placeholder, B]);
    expect(reads()).toBe(1);

    act(() => channel.onFallbackPoll());
    expect(reads()).toBe(2);
  });

  /** Every scored exchange is a realtime event: it re-reads the bouts, never the person list. */
  it('does not re-read the list on a realtime event', async () => {
    vi.mocked(loadRefereeConflictInputs).mockResolvedValue(listOf(known));
    vi.mocked(loadScheduleAndProgramme).mockResolvedValue({
      ok: true,
      matches: [placeholder, B],
      programmeBlocks: [],
      poolBars: [],
    } as never);
    await openBoard([placeholder, B]);

    act(() => channel.onEvent());
    await wait(DEBOUNCE_MS * 2);
    expect(vi.mocked(loadScheduleAndProgramme)).toHaveBeenCalledTimes(1);
    expect(reads()).toBe(1);
  });
});
