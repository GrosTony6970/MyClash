// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MatchScoreCorrection } from './match-row';
import { useMatchLiveChannel } from './use-match-live-channel';

/**
 * What the bout's page says of its own picture while it polls. The page's read swallows each failure,
 * so a poll that failed looked like one that worked: a phone with no network said "Slower updates"
 * over an old score, and never "Not updating".
 *
 * And `landed`: the first picture is confirmed, so a change after it may move (call O).
 */
const wire = vi.hoisted(() => ({
  status: null as ((status: string) => void) | null,
  heard: new Map<string, (payload: { new: unknown }) => void>(),
}));
vi.mock('../../../../../src/lib/supabase', () => {
  const channel = {
    on: (
      _kind: string,
      spec: Record<string, string>,
      hear: (payload: { new: unknown }) => void,
    ) => {
      wire.heard.set(`${spec['table']} ${spec['event']}`, hear);
      return channel;
    },
    subscribe: (callback: (status: string) => void) => {
      wire.status = callback;
      return channel;
    },
  };
  return { supabase: { channel: () => channel, removeChannel: async () => undefined } };
});

let root: Root;
let host: HTMLDivElement;
let corrections: MatchScoreCorrection[] = [];
let shown: ReturnType<typeof useMatchLiveChannel>;
/** What the next poll says: did it read the bout? */
let reads: boolean;
/** The catch-up read after a drop: says the same, when it has landed. */
let catchUp: () => Promise<boolean>;

const BOUT = {
  status: 'running',
  hiddenFromPublic: false,
  redSideId: 'reg-ada',
  blueSideId: 'reg-mary',
} as const;
const noop = () => undefined;
const nothing = async () => undefined;
const refreshLive = async () => reads;
const refresh = () => catchUp();
const HIDDEN = { ...BOUT, hiddenFromPublic: true };

function Page({ realtimeDisabled, hidden }: { realtimeDisabled: boolean; hidden: boolean }) {
  shown = useMatchLiveChannel({
    matchId: 'm-1',
    isFinal: false,
    match: hidden ? HIDDEN : BOUT,
    realtimeDisabled,
    refresh,
    refreshLive,
    setMatch: noop,
    setExchanges: noop,
    setPenalties: noop,
    setCorrections: (next) => {
      corrections = typeof next === 'function' ? next(corrections) : next;
    },
    setProtests: noop,
    refreshLineups: nothing,
  });
  return null;
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  reads = true;
  catchUp = async () => reads;
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const open = (realtimeDisabled = false, hidden = false) =>
  act(async () => root.render(<Page realtimeDisabled={realtimeDisabled} hidden={hidden} />));
const say = (status: string) => act(async () => wire.status?.(status));
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

describe('the freshness of a bout page that polls', () => {
  it('says that nothing lands once three polls failed, and takes it back at the next read', async () => {
    await open();
    await say('CHANNEL_ERROR');
    await wait(5_000);
    expect(shown.freshness.kind).toBe('polling');

    reads = false;
    await wait(17_000);
    expect(shown.freshness.kind).toBe('stale');

    reads = true;
    await wait(5_000);
    expect(shown.freshness.kind).toBe('polling');
  });

  it('one poll that fails between two that read says nothing', async () => {
    await open();
    await say('CHANNEL_ERROR');
    reads = false;
    await wait(5_000);
    reads = true;
    await wait(6_000);

    expect(shown.freshness.kind).toBe('polling');
  });

  it('a page opened with no network says so too, while the channel tries again', async () => {
    reads = false;
    await open();
    for (let second = 0; second < 17; second += 1) {
      await say('CHANNEL_ERROR');
      await wait(1_000);
    }

    expect(shown.freshness.kind).toBe('stale');
  });

  it('a hidden bout whose polls all fail says so too, under a channel that never drops', async () => {
    reads = false;
    await open(false, true);
    await say('SUBSCRIBED');
    await wait(14_000);
    expect(shown.freshness.kind).toBe('polling');

    await wait(3_000);
    expect(shown.freshness.kind).toBe('stale');
    expect(shown.landed).toBe(false);
  });
});

describe('a score correction on the live channel (ruling 2054)', () => {
  it('comes once, and its undo takes its row', async () => {
    corrections = [];
    await open();
    const row = { id: 'k-1', points: 2, voided: false } as MatchScoreCorrection;
    const hear = (event: string, next: object) =>
      act(async () => wire.heard.get(`match_score_corrections ${event}`)!({ new: next }));

    await hear('INSERT', row);
    // The catch-up read and the event can both bring it.
    await hear('INSERT', row);
    expect(corrections).toEqual([row]);
    await hear('UPDATE', { ...row, voided: true });
    expect(corrections).toEqual([{ ...row, voided: true }]);
  });
});

describe('landed', () => {
  it('is false until the channel is up, and stays true when the channel drops', async () => {
    await open();
    expect(shown.landed).toBe(false);

    await say('SUBSCRIBED');
    expect(shown.landed).toBe(true);

    reads = false;
    await say('CHANNEL_ERROR');
    expect(shown.landed).toBe(true);
  });

  it('after a drop, waits for the catch-up read, and for one that read the bout', async () => {
    reads = false;
    let answer: (read: boolean) => void = noop;
    catchUp = () => new Promise((resolve) => (answer = resolve));
    await open();
    await say('CHANNEL_ERROR');
    await say('SUBSCRIBED');
    expect(shown.landed).toBe(false);
    await act(async () => answer(false));
    expect(shown.landed).toBe(false);

    await say('CHANNEL_ERROR');
    await say('SUBSCRIBED');
    await act(async () => answer(true));
    expect(shown.landed).toBe(true);
  });

  it('on a bout hidden from the public, only the poll counts: its channel brings nothing', async () => {
    reads = false;
    await open(false, true);
    await say('SUBSCRIBED');
    expect(shown.landed).toBe(false);

    reads = true;
    await wait(5_000);
    expect(shown.landed).toBe(true);
  });

  it('is true once a poll read the bout, with no channel', async () => {
    await open(true);
    expect(shown.landed).toBe(true);
  });

  it('is false while each poll fails, and true with the first one that reads', async () => {
    reads = false;
    await open(true);
    await wait(5_000);
    expect(shown.landed).toBe(false);

    reads = true;
    await wait(5_000);
    expect(shown.landed).toBe(true);
  });
});
