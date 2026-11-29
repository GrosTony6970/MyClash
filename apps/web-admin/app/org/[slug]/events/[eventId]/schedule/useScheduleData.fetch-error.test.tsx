import { act, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/i18n/I18nProvider';
import {
  loadBootstrap,
  loadRefereeConflictInputs,
  loadScheduleAndProgramme,
} from './schedule-reads';
import { useScheduleData } from './useScheduleData';

/**
 * The schedule board's "load failed" banner against the 30 s re-read (ruling 110a).
 *
 * The board is re-read every 30 s even while the live channel is up. A failed
 * re-read raises the banner; it used to stay up after every later re-read
 * succeeded, so one wifi blip left a red alert on a board that was fine. A good
 * re-read now takes down the banner a failed re-read raised, and only that one:
 * a failed first load is not something the re-read repairs.
 */

vi.mock('./schedule-reads', () => ({
  loadBootstrap: vi.fn(),
  loadRefereeConflictInputs: vi.fn(),
  loadScheduleAndProgramme: vi.fn(),
}));
vi.mock('./useRefereeCrewConflicts', () => ({ useRefereeCrewConflicts: () => ({ result: null }) }));
vi.mock('@/lib/supabase-browser', () => ({ useRealtimeWithFallback: () => {} }));

const BOOTSTRAP_OK = {
  ok: true,
  data: {
    lices: [],
    matches: [],
    timezone: 'Europe/Paris',
    days: [],
    programmeBlocks: [],
    poolBars: [],
  },
};
const RELOAD_OK = { ok: true, matches: [], programmeBlocks: [], poolBars: [] };
const failure = (source: 'lices' | 'schedule') => ({
  ok: false,
  source,
  failure: { kind: 'network' },
});

type Board = ReturnType<typeof useScheduleData>;
let board: Board;

/** Hands the hook's latest value out after each render (never during one). */
function Probe({ onBoard }: { onBoard: (value: Board) => void }) {
  const value = useScheduleData({ eventId: 'ev1', apiUrl: 'http://api.test', isBusy: () => false });
  useEffect(() => onBoard(value));
  return null;
}

async function settle() {
  for (let i = 0; i < 3; i++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

let root: Root;

async function openBoard() {
  root = createRoot(document.createElement('div'));
  await act(async () => {
    root.render(
      <I18nProvider locale="en">
        <Probe
          onBoard={(value) => {
            board = value;
          }}
        />
      </I18nProvider>,
    );
  });
  await settle();
}

async function reread(result: unknown) {
  vi.mocked(loadScheduleAndProgramme).mockResolvedValueOnce(result as never);
  await act(async () => board.refetchScheduleAndBlocks());
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.mocked(loadBootstrap).mockReset();
  vi.mocked(loadScheduleAndProgramme).mockReset();
  vi.mocked(loadRefereeConflictInputs).mockResolvedValue({
    ok: false,
    failure: { kind: 'aborted' },
  } as never);
});

afterEach(() => {
  act(() => root.unmount());
});

describe('schedule board banner against the 30 s re-read', () => {
  it('a good re-read takes down the banner a failed re-read raised', async () => {
    vi.mocked(loadBootstrap).mockResolvedValue(BOOTSTRAP_OK as never);
    await openBoard();
    expect(board.fetchError).toBeNull();

    await reread(failure('schedule'));
    expect(board.fetchError).not.toBeNull();

    await reread(RELOAD_OK);
    expect(board.fetchError).toBeNull();
  });

  it('a good re-read leaves up the banner of a failed first load', async () => {
    vi.mocked(loadBootstrap).mockResolvedValue(failure('lices') as never);
    await openBoard();
    const firstLoad = board.fetchError;
    expect(firstLoad).not.toBeNull();

    await reread(RELOAD_OK);
    expect(board.fetchError).toBe(firstLoad);
  });
});

describe('the live referee check on the board', () => {
  it('is unavailable when its read was refused, so the banner can say so', async () => {
    vi.mocked(loadBootstrap).mockResolvedValue(BOOTSTRAP_OK as never);
    vi.mocked(loadRefereeConflictInputs).mockResolvedValue({ ok: false, failure: null });
    await openBoard();
    expect(board.refereeConflictsUnavailable).toBe(true);
  });

  it('is available when its read loaded', async () => {
    vi.mocked(loadBootstrap).mockResolvedValue(BOOTSTRAP_OK as never);
    vi.mocked(loadRefereeConflictInputs).mockResolvedValue({
      ok: true,
      assignments: [],
      registrations: [],
      teamMembers: [],
      sides: [],
      rules: {
        ownPool: true,
        ownPoolSpan: true,
        twoRoles: true,
        attendWorkshop: true,
        restSlots: 1,
        maxBoutsPerDay: 0,
      },
    });
    await openBoard();
    expect(board.refereeConflictsUnavailable).toBe(false);
  });
});

describe('the day the schedule board opens on (O6)', () => {
  const twoDays = (timezone: string) => ({
    ok: true,
    data: { ...BOOTSTRAP_OK.data, timezone, days: ['2025-05-03', '2025-05-04'] },
  });

  afterEach(() => vi.useRealTimers());

  it("opens on today, read on the Event's clock, when the Event runs today", async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    // 23:30 UTC on the 3rd is already the 4th in Paris.
    vi.setSystemTime(new Date('2025-05-03T23:30:00Z'));
    vi.mocked(loadBootstrap).mockResolvedValue(twoDays('Europe/Paris') as never);
    await openBoard();
    expect(board.activeDay).toBe('2025-05-04');
  });

  it('opens on day 1 when the Event does not run today', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2025-05-10T09:00:00Z'));
    vi.mocked(loadBootstrap).mockResolvedValue(twoDays('Europe/Paris') as never);
    await openBoard();
    expect(board.activeDay).toBe('2025-05-03');
  });
});
