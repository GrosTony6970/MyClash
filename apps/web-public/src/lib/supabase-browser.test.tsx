// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as Ui from '@myclash/ui';
import { useRealtimeWithFallback } from './supabase-browser';

/**
 * Bob opens a page with no network: the channel fails, and the page polls in vain. The network comes back
 * and the channel connects for the first time. The poll stops there, so one more read must go out, or the
 * page stays on what it had until the next hit.
 */
const wire = vi.hoisted(() => ({ say: (_status: string) => undefined as void }));
vi.mock('./supabase', () => {
  const channel = {
    on: () => channel,
    subscribe: (callback: (status: string) => void) => {
      wire.say = callback;
      return channel;
    },
  };
  return { supabase: { channel: () => channel, removeChannel: async () => undefined } };
});
vi.mock('@myclash/ui', async (importOriginal) => ({
  ...(await importOriginal<typeof Ui>()),
  useRuntimeFlags: () => null,
  getRuntimeFlagsCached: () => ({ realtimeDisabled: false }),
}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const poll = vi.fn();
function Probe() {
  useRealtimeWithFallback({
    channelName: 'c',
    table: 'matches',
    filter: 'id=eq.1',
    onEvent: () => undefined,
    onFallbackPoll: poll,
  });
  return null;
}

let root: Root;
beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'info').mockImplementation(() => undefined);
  poll.mockReset();
  root = createRoot(document.createElement('div'));
  act(() => root.render(<Probe />));
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  vi.restoreAllMocks();
});
const say = (status: string) => act(() => wire.say(status));

describe('the first connection of a live channel', () => {
  it('reads nothing when the page was never without it', () => {
    say('SUBSCRIBED');
    expect(poll).not.toHaveBeenCalled();
  });

  it('reads once more when the page polled until then, and the poll stops', () => {
    say('CHANNEL_ERROR');
    expect(poll).toHaveBeenCalledTimes(1);
    say('SUBSCRIBED');
    expect(poll).toHaveBeenCalledTimes(2);
    act(() => vi.advanceTimersByTime(120_000));
    expect(poll).toHaveBeenCalledTimes(2);
  });
});
