// @vitest-environment jsdom
import type { SupabaseClient } from '@supabase/supabase-js';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ClockSnapshot, DisplayMatch } from '../types/match-events';
import type { LiveMatchRead } from './live-match-read';
import { useLiveMatch } from './useLiveMatch';

/**
 * Two reads of one bout that land in the wrong order. The table presses twice, and the answer of the
 * second press comes back first: the TV must not go back a step when the first one lands. A read here
 * lands when the test says so.
 */
const reads = vi.hoisted(() => ({ out: [] as Array<(read: unknown) => void> }));
vi.mock('./live-match-read', async (original) => ({
  ...(await original<typeof import('./live-match-read')>()),
  readLiveMatch: () => new Promise((land) => reads.out.push(land)),
}));

const NO_CHANNEL = {
  channel: () => {
    const channel = { on: () => channel, subscribe: () => channel };
    return channel;
  },
  removeChannel: async () => 'ok',
} as unknown as SupabaseClient;

const atStep = (presentationStep: DisplayMatch['presentationStep']): LiveMatchRead => ({
  ok: true,
  match: { id: 'final', status: 'scheduled', presentationStep } as DisplayMatch,
});
const failed = (status: number, clock?: ClockSnapshot['status']): LiveMatchRead => ({
  ok: false,
  error: { status, message: 'lost' },
  clock: clock && { status: clock, activeMs: 0, runningFrom: null },
});
const withClock = (read: LiveMatchRead, status: ClockSnapshot['status']): LiveMatchRead => ({
  ...read,
  clock: { status, activeMs: 0, runningFrom: null },
});

let root: Root;
let host: HTMLDivElement;
let refresh: () => Promise<void>;

/** What the scoreboard's own clock says, the newest one heard, and whether the bout was refused. */
let clocks: string;
let refused: boolean | undefined;

function Screen({ bout = 'final' }: { bout?: string }) {
  const live = useLiveMatch('http://api.test', bout, NO_CHANNEL);
  refresh = live.refresh;
  clocks = `${live.clock?.status ?? '-'} ${live.newestClock?.status ?? '-'}`;
  refused = live.loadError?.refused;
  return `step ${live.match?.presentationStep ?? '-'}, error ${live.loadError?.status ?? '-'}`;
}

/** The answer of read `n` (the first one is the screen's own, at its start) reaches the screen. */
const land = (n: number, read: LiveMatchRead) => act(async () => reads.out[n]!(read));
const press = () => act(async () => void refresh());

beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  reads.out = [];
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  await act(async () => root.render(<Screen />));
  await land(0, atStep(1));
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('two reads of a bout that land in the wrong order', () => {
  it("keeps step 3 when the answer of step 2's read lands after it", async () => {
    await press();
    await press();
    await land(2, atStep(3));
    expect(host.textContent).toBe('step 3, error -');

    await land(1, atStep(2));
    expect(host.textContent).toBe('step 3, error -');
  });

  it('does not show the failure of an older read over a newer answer', async () => {
    await press();
    await press();
    await land(2, atStep(3));
    await land(1, failed(500));
    expect(host.textContent).toBe('step 3, error -');
  });

  // Every answer but the last one asked would be none at all, on a link slower than the poll.
  it('takes an answer although a newer read is out', async () => {
    await press();
    await press();
    await land(1, atStep(2));
    expect(host.textContent).toBe('step 2, error -');
    await land(2, atStep(3));
    expect(host.textContent).toBe('step 3, error -');
  });

  // The slow one carries the new score. On a panel that never polls, the error would stay for ever.
  it('shows a good answer that lands after a newer read has failed', async () => {
    await press();
    await press();
    await land(2, failed(500));
    expect(host.textContent).toBe('step 1, error 500');
    await land(1, atStep(2));
    expect(host.textContent).toBe('step 2, error -');
  });

  // The bout is hidden from the public between the two reads.
  it('does not bring a refused bout back with an older good answer', async () => {
    await press();
    await press();
    await land(2, failed(404));
    await land(1, atStep(2));
    expect(host.textContent).toBe('step 1, error 404');
  });
});

describe('a bout that is refused', () => {
  it('stays refused when the next read fails in passing, until one answers', async () => {
    await press();
    await land(1, failed(500));
    expect(refused).toBe(false);
    await press();
    await land(2, failed(404));
    expect(refused).toBe(true);
    await press();
    await land(3, failed(503));
    expect([host.textContent, refused]).toEqual(['step 1, error 503', true]);

    await press();
    await land(4, atStep(2));
    await press();
    await land(5, failed(503));
    expect(refused).toBe(false);
  });
});

/** The scoreboard's own clock is as it was: only the presentation asks for the newest one. */
describe('the clock beside a failed read of the bout', () => {
  beforeEach(async () => {
    await press();
    await land(1, withClock(atStep(2), 'idle'));
  });

  it('is the newest one, and leaves the clock of the scoreboard alone', async () => {
    expect(clocks).toBe('idle idle');
    await press();
    await land(2, failed(500, 'running'));
    expect(clocks).toBe('idle running');
    // The next one says nothing of the clock: what was heard holds.
    await press();
    await land(3, failed(0));
    expect(clocks).toBe('idle running');
  });

  it('is not taken back by an older read, good or failed', async () => {
    await press();
    await press();
    await press();
    await land(4, failed(500, 'running'));
    await land(3, failed(500, 'idle'));
    expect(clocks).toBe('idle running');
    await land(2, withClock(atStep(3), 'idle'));
    expect(host.textContent).toBe('step 3, error -');
    expect(clocks).toBe('idle running');
  });

  it('is replaced by a newer good read: the bout was reset', async () => {
    await press();
    await land(2, failed(500, 'running'));
    await press();
    await land(3, withClock(atStep(null), 'idle'));
    expect(clocks).toBe('idle idle');
  });

  // The piste's TV keeps the bout before on the screen until the next one is read.
  it('is not the clock of another bout than the one on the screen', async () => {
    await act(async () => root.render(<Screen bout="bronze" />));
    await land(2, failed(500, 'running'));
    expect(host.textContent).toBe('step 2, error 500');
    expect(clocks).toBe('idle idle');

    await press();
    await land(3, atStep(1));
    expect(clocks).toBe('- -');
  });
});
