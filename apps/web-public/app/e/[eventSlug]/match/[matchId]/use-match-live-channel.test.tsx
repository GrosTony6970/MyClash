// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useMatchLiveChannel } from './use-match-live-channel';

/**
 * What the bout's page says of its own picture while it polls. The page's read swallows each failure,
 * so a poll that failed looked like one that worked: a phone with no network said "Slower updates"
 * over an old score, and never "Not updating".
 */
const wire = vi.hoisted(() => ({ status: null as ((status: string) => void) | null }));
vi.mock('../../../../../src/lib/supabase', () => {
  const channel = {
    on: () => channel,
    subscribe: (callback: (status: string) => void) => {
      wire.status = callback;
      return channel;
    },
  };
  return { supabase: { channel: () => channel, removeChannel: async () => undefined } };
});

let root: Root;
let host: HTMLDivElement;
let shown: ReturnType<typeof useMatchLiveChannel>;
/** What the next poll says: did it read the bout? */
let reads: boolean;

const BOUT = {
  status: 'running',
  hiddenFromPublic: false,
  redSideId: 'reg-ada',
  blueSideId: 'reg-mary',
} as const;
const noop = () => undefined;
const nothing = async () => undefined;
const refreshLive = async () => reads;

function Page() {
  shown = useMatchLiveChannel({
    matchId: 'm-1',
    isFinal: false,
    match: BOUT,
    realtimeDisabled: false,
    refresh: nothing,
    refreshLive,
    setMatch: noop,
    setExchanges: noop,
    setPenalties: noop,
    setProtests: noop,
    refreshLineups: nothing,
  });
  return null;
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  reads = true;
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const open = () => act(async () => root.render(<Page />));
const say = (status: string) => act(async () => wire.status?.(status));
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

describe('the freshness of a bout page that polls', () => {
  it('says that nothing lands once three polls failed, and takes it back at the next read', async () => {
    await open();
    await say('CHANNEL_ERROR');
    await wait(5_000);
    expect(shown.kind).toBe('polling');

    reads = false;
    await wait(17_000);
    expect(shown.kind).toBe('stale');

    reads = true;
    await wait(5_000);
    expect(shown.kind).toBe('polling');
  });

  it('one poll that fails between two that read says nothing', async () => {
    await open();
    await say('CHANNEL_ERROR');
    reads = false;
    await wait(5_000);
    reads = true;
    await wait(6_000);

    expect(shown.kind).toBe('polling');
  });

  it('a page opened with no network says so too, while the channel tries again', async () => {
    reads = false;
    await open();
    for (let second = 0; second < 17; second += 1) {
      await say('CHANNEL_ERROR');
      await wait(1_000);
    }

    expect(shown.kind).toBe('stale');
  });
});
