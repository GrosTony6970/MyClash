// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiRequest } from '@myclash/api-client';
import type * as ApiClient from '@myclash/api-client';
import {
  BEAT,
  HITS,
  ROW,
  SUMMARY,
  board,
  button,
  hit,
  lit,
  open,
  page,
  picture,
  play,
  settle,
  small,
  wait,
  world,
} from './replay-page.fixtures';

/**
 * A bout that ends while its page is open, and changes while it plays (ruling 1956; the design's test 9):
 * a live bout's score never goes back, on anybody's screen.
 */
type Push = (payload: unknown) => void;
const wire = vi.hoisted(() => ({
  status: null as ((status: string) => void) | null,
  matches: null as Push | null,
}));
vi.mock('../../../../../src/lib/supabase', () => {
  const channel = {
    on: (_kind: string, spec: { table: string }, handler: Push) => {
      if (spec.table === 'matches') wire.matches = handler;
      return channel;
    },
    subscribe: (callback: (status: string) => void) => {
      wire.status = callback;
      return channel;
    },
  };
  return { supabase: { channel: () => channel, removeChannel: async () => undefined } };
});
vi.mock('../../../../../src/lib/supabase-browser', () => ({
  useRealtimeDisabled: () => false,
  useRealtimeWithFallback: () => null,
}));
vi.mock('../../../../../src/lib/api-url', () => ({ getPublicApiUrl: () => 'https://api.test' }));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

const fetchMock = vi.fn(async (url: string) => ({
  ok: true,
  status: 200,
  json: async () => {
    if (url.endsWith('/m-1')) return world.row;
    if (url.endsWith('/summary')) return SUMMARY;
    return url.endsWith('/exchanges') ? structuredClone(world.exchanges) : [];
  },
}));
beforeEach(() => {
  vi.mocked(apiRequest).mockImplementation(async () => ({ ok: true, data: [] }) as never);
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.mocked(apiRequest).mockReset();
  vi.unstubAllGlobals();
});

describe('a bout that ends while its page is open', () => {
  /** In play at 3–2, then over: the channel says it. */
  const openLiveThenEnd = async () => {
    await open({ status: 'running', winner_registration_id: null, end_reason: null });
    await act(async () => wire.status?.('SUBSCRIBED'));
    expect(button('Play')).toBeUndefined();
    await push({});
    await settle();
    expect(button('Play')).toBeDefined();
  };
  const push = (row: object) => {
    world.row = { ...ROW, ...row };
    return act(async () => wire.matches?.({ new: world.row }));
  };
  /** The channel drops, and the page reads the bout at once. */
  const poll = async () => {
    fetchMock.mockClear();
    await act(async () => wire.status?.('CHANNEL_ERROR'));
    await act(async () => vi.advanceTimersByTimeAsync(0));
    expect(fetchMock).toHaveBeenCalled();
  };
  const readIt = (row: object) => {
    world.row = { ...ROW, ...row };
    return poll();
  };

  it('a poll that brings the same rows does not stop the replay', async () => {
    await openLiveThenEnd();
    await play();
    await wait(BEAT * 2);
    await poll();
    expect([picture(), !!button('Pause')]).toEqual([['1–2', '1–2', '2'], true]);
    await wait(BEAT);
    expect(lit()).toBe('3');
  });

  it('a corrected hit stops it, and the page shows the new result', async () => {
    await openLiveThenEnd();
    await play();
    await wait(BEAT * 2);
    world.exchanges = [
      { ...HITS[4]!, voided: true },
      ...HITS.slice(0, 4),
      { ...hit(6, 'red', 2), corrected_exchange_id: 'x5' },
    ];
    world.row = { ...ROW, red_score: 4 };
    await poll();
    expect([board(), small(), !!button('Play')]).toEqual(['4–2', '4–2', true]);
    await wait(BEAT * 20);
    expect(board()).toBe('4–2');
  });

  it('the result of a replay that is over is not said again for a corrected bout', async () => {
    await openLiveThenEnd();
    await play();
    await wait(BEAT * 6);
    expect(page().textContent).toContain('End of the replay: Léa Fontaine 3, Marc Petit 2');
    world.exchanges = [...HITS.slice(0, 4), { ...HITS[4]!, scoreDelta: 2 }];
    world.row = { ...ROW, red_score: 4 };
    await poll();
    expect([board(), !!button('Play')]).toEqual(['4–2', true]);
    expect(page().textContent).not.toContain('End of the replay');
  });

  it('between the two halves of a correction Play goes away, and comes back', async () => {
    await openLiveThenEnd();
    world.exchanges = [...HITS.slice(0, 4), { ...HITS[4]!, voided: true }];
    await poll();
    expect([board(), button('Play')]).toEqual(['3–2', undefined]);
    world.exchanges = HITS;
    await act(async () => wire.status?.('SUBSCRIBED'));
    await act(async () => vi.advanceTimersByTimeAsync(0));
    expect(button('Play')).toBeDefined();
  });

  it.each([
    ['reopened', { status: 'running', winner_registration_id: null, end_reason: null }, push],
    // The channel never says it: only the read of a member of its club does, and the page reads when it polls.
    ['hidden', { hiddenFromPublic: true }, readIt],
  ])('%s, it loses Play and has its own score in the same paint', async (_what, row, comes) => {
    await openLiveThenEnd();
    await play();
    await wait(BEAT * 2);
    /** The board at each change of the page, from the one that takes the replay's button away. */
    const boards: string[] = [];
    const watch = new MutationObserver(() => {
      if (!button('Pause')) boards.push(board());
    });
    watch.observe(page(), { subtree: true, childList: true, characterData: true });
    await comes(row);
    await wait(BEAT * 20);
    watch.disconnect();
    expect(new Set(boards)).toEqual(new Set(['3–2']));
    expect([button('Play'), button('Pause')]).toEqual([undefined, undefined]);
    // The same bout, finished again: it stands on its result, not where the old replay was.
    await push({});
    await settle();
    expect([board(), !!button('Play')]).toEqual(['3–2', true]);
  });
});
