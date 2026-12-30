// @vitest-environment jsdom
import type { SupabaseClient } from '@supabase/supabase-js';
import { act, useEffect, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { DisplayMatch } from '../types/match-events';
import type { PresentationShowProps } from '../types/presentation-slot';
import type { FreshnessChipProps } from './FreshnessChip';
import { TVScoreboard } from './TVScoreboard';

/**
 * When the scoreboard gives its place to the presentation, and takes it back (rulings 1824, 1829).
 * The presentation itself is a stand-in here, that writes down what it is told; its own tests are in
 * `src/presentation/`. The live read is stubbed: `paint` is what the TV holds at that paint.
 */
interface Live {
  match: DisplayMatch | null;
  clock: { status: string };
  /** What a failed read heard of the clock; else the same as `clock`. */
  newestClock?: { status: string };
  loadError: { status: number; message: string; refused: boolean } | null;
  freshness: { kind: string };
}
const live = vi.hoisted(() => ({ now: {} as unknown }));
vi.mock('../hooks/useLiveMatch', () => ({
  useLiveMatch: () => ({
    penalties: [],
    corrections: [],
    protests: [],
    exchanges: [],
    elapsedMs: 0,
    connected: true,
    refresh: async () => {},
    newestClock: (live.now as Live).clock,
    ...(live.now as Live),
  }),
}));
vi.mock('../hooks/useWakeLock', () => ({ useWakeLock: () => {} }));

const FINAL: DisplayMatch = {
  id: 'final',
  status: 'scheduled',
  matchNumberLabel: 'F',
  redScore: 0,
  blueScore: 0,
  redSideId: 'reg-anna',
  blueSideId: 'reg-chloe',
  winnerSideId: null,
  redFighterName: 'Anna Verdier',
  blueFighterName: 'Chloé Marchand',
  redColour: null,
  blueColour: null,
  redLogoUrl: null,
  blueLogoUrl: null,
  startedAt: null,
  endedAt: null,
  presentable: true,
  presentationStep: null,
};

let mounts: number;
let told: PresentationShowProps | null;
/** The stand-in: it says the step it is told, and draws nothing with no step. */
function Show(props: PresentationShowProps) {
  told = props;
  useEffect(() => {
    mounts += 1;
  }, []);
  return props.step === null ? null : <p>presenting {props.step}</p>;
}

let root: Root;
let host: HTMLDivElement;

interface Screen {
  /** The bout that the screen shows now: the piste's TV keeps this scoreboard from bout to bout. */
  matchId?: string;
  joinsLive?: boolean;
  slot?: typeof Show | null;
}
/** What the TV holds at this paint: what is not said is as the scoreboard waits for its start. */
function paint(match: Partial<DisplayMatch> | null, more: Partial<Live> = {}, screen?: Screen) {
  live.now = {
    match: match && { ...FINAL, ...match },
    clock: { status: 'idle' },
    loadError: null,
    freshness: { kind: 'live' },
    ...more,
  };
  draw(screen);
}
function draw(screen: Screen = {}) {
  act(() =>
    root.render(
      <TVScoreboard
        matchId={screen.matchId ?? 'final'}
        apiBaseUrl="http://api.test"
        supabaseClient={{} as SupabaseClient}
        onBoutOver={() => {}}
        teamShow={null}
        presentation={screen.slot === undefined ? Show : screen.slot}
        joinsLive={screen.joinsLive}
        t={(key) => key}
      />,
    ),
  );
}
const board = () => host.textContent!.includes('scoring.lice.eventsHeader');
const presented = () => /presenting (\d)/.exec(host.textContent!)?.[1] ?? null;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  mounts = 0;
  told = null;
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('the scoreboard and the presentation', () => {
  it('reads ahead behind the scoreboard, takes its place at a step, and gives it back', () => {
    paint({});
    expect([board(), presented(), told?.step]).toEqual([true, null, null]);

    paint({ presentationStep: 1 });
    expect([board(), presented()]).toEqual([false, '1']);

    // "Stop" on the pad.
    paint({ presentationStep: null });
    expect([board(), presented()]).toEqual([true, null]);
    // One and the same all along: it keeps what it read.
    expect(mounts).toBe(1);
  });

  it.each([1, 2, 3, 4] as const)('is over at step %i as soon as the clock runs', (step) => {
    paint({ presentationStep: step });
    expect(presented()).toBe(String(step));
    paint({ presentationStep: step }, { clock: { status: 'running' } });
    expect([board(), presented()]).toEqual([true, null]);
  });

  // The bronze bout starts on the piste, and every read of it answers 500: its clock runs unseen.
  it('does not hold the step of the bout before, when the bout on the screen cannot be read', () => {
    const FAILS = { status: 500, message: 'HTTP 500', refused: false };
    paint({ presentationStep: 2 });
    paint({ presentationStep: 2 }, { loadError: FAILS });
    expect(presented(), 'the bout on the screen holds its own step').toBe('2');

    paint({ presentationStep: 2 }, { loadError: FAILS }, { matchId: 'bronze' });
    expect(presented()).toBeNull();
    expect(host.textContent).toContain('scoring.scoreboard.loadError');
  });

  // No flash of the final's 0-0 while the next bout is read for the first time.
  it('leaves the step until the next bout is read, when nothing failed', () => {
    paint({ presentationStep: 2 });
    paint({ presentationStep: 2 }, {}, { matchId: 'bronze' });
    expect(presented()).toBe('2');
  });

  // Review Focus 5: the organiser turned the setting off with the final on the screen.
  it('is not mounted for a bout that cannot be presented, whatever its step says', () => {
    paint({ presentationStep: 2, presentable: false });
    expect(board()).toBe(true);
    expect(mounts).toBe(0);
  });

  it('leaves a screen that has no presentation its scoreboard', () => {
    paint({ presentationStep: 2 }, {}, { slot: null });
    expect(board()).toBe(true);
  });

  it('gives its place to two teams too', () => {
    const team = { size: 3, members: [] };
    paint({ presentationStep: 2, redTeam: team, blueTeam: team });
    expect(presented()).not.toBeNull();
    expect(board()).toBe(false);
  });

  it('is told the names and the swapped sides of this screen', () => {
    paint({ presentationStep: 1 });
    expect(told).toMatchObject({
      names: { red: 'Anna Verdier', blue: 'Chloé Marchand' },
      mirror: false,
      apiBaseUrl: 'http://api.test',
    });
  });
});

// On the scoreboard's own terms: only once the picture is old, and not in the first four seconds.
it('hands the connection chip on when the TV has stopped hearing from the server', () => {
  vi.useFakeTimers();
  paint({ presentationStep: 1 });
  expect(told?.connectionCue).toBeNull();
  live.now = { ...(live.now as Live), freshness: { kind: 'stale' } };
  draw();
  expect(told?.connectionCue).toBeNull();
  act(() => vi.advanceTimersByTime(4_000));
  expect(told?.connectionCue).not.toBeNull();
  vi.useRealTimers();
});

describe('a read of the bout that fails', () => {
  const FAILED = { loadError: { status: 500, message: 'lost', refused: false } };
  const REFUSED = { loadError: { status: 404, message: 'Match not found', refused: true } };

  it('leaves the step on the screen, and the presentation goes on from there', () => {
    paint({});
    paint({ presentationStep: 2 });
    paint({ presentationStep: 2 }, FAILED);
    expect(presented()).toBe('2');
    expect(host.textContent).not.toContain('loadError');

    paint({ presentationStep: 3 });
    expect(presented()).toBe('3');
    expect(mounts).toBe(1);
  });

  // The Tournament is unpublished, or the bout deleted: the hall must not go on reading about a person.
  it('takes the step away at once when the bout is refused', () => {
    paint({ presentationStep: 2 });
    paint({ presentationStep: 2 }, REFUSED);
    expect(presented()).toBeNull();
    expect(host.textContent).toContain('scoring.scoreboard.loadError');
    expect(host.textContent).not.toMatch(/Verdier|Marchand/);
  });

  // As for a bout in play today: its board is not drawn while its read fails.
  it('ends the step when the clock runs all the same, and shows the failure', () => {
    paint({ presentationStep: 2 });
    paint({ presentationStep: 2 }, { ...FAILED, newestClock: { status: 'running' } });
    expect(presented()).toBeNull();
    expect(host.textContent).toContain('scoring.scoreboard.loadError');
  });

  it('says beside the step that nothing comes in, though the live channel is up', () => {
    const chip = () => (told?.connectionCue as ReactElement<FreshnessChipProps> | null)?.props;
    paint({ presentationStep: 2 });
    expect(chip()).toBeUndefined();
    paint({ presentationStep: 2 }, FAILED);
    expect(chip()?.freshness).toEqual({ kind: 'stale' });
    paint({ presentationStep: 2 });
    expect(chip()).toBeUndefined();
  });

  it('still says so on the scoreboard', () => {
    paint({}, FAILED);
    expect(host.textContent).toContain('scoring.scoreboard.loadError');
  });
});

describe('live: may what arrives move?', () => {
  it('is false on a TV that opens or is loaded again on a step', () => {
    paint(null);
    paint({ presentationStep: 2 });
    expect(told?.live).toBe(false);
  });

  it('is true for a press on a TV that shows the scoreboard', () => {
    paint({});
    paint({ presentationStep: 1 });
    expect(told?.live).toBe(true);
  });

  it('is true when the screen says that it was on: the piste TV and its waiting card', () => {
    paint(null, {}, { joinsLive: true });
    paint({ presentationStep: 1 }, {}, { joinsLive: true });
    expect(told?.live).toBe(true);
  });

  it('is false after a gap, and true again at the press that follows', () => {
    paint({ presentationStep: 1 });
    // No read landed for a while: the same bout, the same picture, and the chip says it is old.
    live.now = { ...(live.now as Live), freshness: { kind: 'stale' } };
    draw();
    paint({ presentationStep: 3 });
    expect(told?.live).toBe(false);
    paint({ presentationStep: 4 });
    expect(told?.live).toBe(true);
  });
});
