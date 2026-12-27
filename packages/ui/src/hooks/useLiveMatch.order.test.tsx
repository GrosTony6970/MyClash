// @vitest-environment jsdom
import type { SupabaseClient } from '@supabase/supabase-js';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { DisplayMatch } from '../types/match-events';
import type { LiveMatchRead } from './live-match-read';
import { useLiveMatch } from './useLiveMatch';

/**
 * Two reads of one bout that land in the wrong order. The table presses twice, and the answer of the
 * second press comes back first: the TV must not go back a step when the first one lands. A read here
 * lands when the test says so.
 */
const reads = vi.hoisted(() => ({ out: [] as Array<(read: unknown) => void> }));
vi.mock('./live-match-read', () => ({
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
const FAILED: LiveMatchRead = { ok: false, error: { status: 500, message: 'lost' } };

let root: Root;
let host: HTMLDivElement;
let refresh: () => Promise<void>;

function Screen() {
  const live = useLiveMatch('http://api.test', 'final', NO_CHANNEL);
  refresh = live.refresh;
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
    await land(1, FAILED);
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
});
