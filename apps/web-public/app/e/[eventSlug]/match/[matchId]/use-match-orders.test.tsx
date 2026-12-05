// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiRequest } from '@myclash/api-client';
import type * as ApiClient from '@myclash/api-client';
import type * as Ui from '@myclash/ui';
import type { DeclaredOrders, DeclaredOrdersAnswer } from '@myclash/types/lineups';
import { useMatchOrders } from './use-match-orders';

/**
 * The public bout page follows the declared pair (slice 5; ruling 1252, Calls 18, 28). It starts
 * from the summary the server rendered, reads `GET matches/:id/orders` on each change of the
 * bout's `match_orders` rows, once when its channel first says `SUBSCRIBED` (a page rendered just
 * before the reveal), and through `useRealtimeWithFallback`'s own backfill and poll otherwise. The
 * realtime hook is the real one; the socket under it is stood in for.
 */
const wire = vi.hoisted(() => ({
  channels: [] as string[],
  bindings: [] as Array<{ spec: Record<string, string>; handler: (payload: unknown) => void }>,
  status: null as ((status: string) => void) | null,
}));

// Relative: this app's tsconfig leaves test files out, and Vite applies its `@/` to the files it holds.
vi.mock('../../../../../src/lib/supabase', () => {
  const channel = {
    on: (_kind: string, spec: Record<string, string>, handler: (payload: unknown) => void) => {
      wire.bindings.push({ spec, handler });
      return channel;
    },
    subscribe: (callback: (status: string) => void) => {
      wire.status = callback;
      return channel;
    },
  };
  return {
    supabase: {
      channel: (name: string) => {
        wire.channels.push(name);
        return channel;
      },
      removeChannel: async () => undefined,
    },
  };
});
vi.mock('../../../../../src/lib/api-url', () => ({ getPublicApiUrl: () => 'https://api.test' }));
vi.mock('@myclash/ui', async (importOriginal) => ({
  ...(await importOriginal<typeof Ui>()),
  useRuntimeFlags: () => null,
  getRuntimeFlagsCached: () => ({ realtimeDisabled: false }),
}));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const DOOR = '/api/v1/matches/m-1/orders';

const pair = (clientUuid: string): DeclaredOrders => ({
  clientUuid,
  recordedAt: '2027-06-21T10:00:00.000Z',
  teams: [
    { teamId: 'team-1', places: [{ position: 1, teamSlotId: 's1', name: 'Zoé', removed: false }] },
    { teamId: 'team-2', places: [{ position: 1, teamSlotId: 's2', name: 'Ben', removed: false }] },
  ],
});

/** What the door answers next. */
let answer: DeclaredOrders | null = pair('pair-2');
const doorReads = () => vi.mocked(apiRequest).mock.calls.filter(([, path]) => path === DOOR);

function Probe({
  initial,
  watch,
  hidden,
}: {
  initial: DeclaredOrdersAnswer | undefined;
  watch: boolean;
  hidden: boolean;
}) {
  const orders = useMatchOrders('m-1', initial, watch, {
    status: 'scheduled',
    hiddenFromPublic: hidden,
  });
  return <p>{orders ? orders.clientUuid : 'none'}</p>;
}

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  wire.channels = [];
  wire.bindings = [];
  wire.status = null;
  answer = pair('pair-2');
  vi.mocked(apiRequest).mockImplementation(
    async () => ({ ok: true, data: { orders: answer } }) as never,
  );
  container = document.createElement('div');
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  vi.mocked(apiRequest).mockReset();
  vi.useRealTimers();
});

async function mount(initial: DeclaredOrdersAnswer | undefined, watch = true, hidden = false) {
  // Keyed by its start: a new start is a new page.
  await act(async () =>
    root.render(<Probe key={String(initial)} initial={initial} watch={watch} hidden={hidden} />),
  );
}
/** The channel says `status`, and the reads it starts settle. */
const say = (status: string) => act(async () => wire.status!(status));
const shown = () => container.textContent;
/** A row of the bout's orders changes, as the socket says it. */
const change = () =>
  wire.bindings[0]!.handler({ eventType: 'INSERT', new: { match_id: 'm-1' }, old: null });

describe("the bout page's declared pair", () => {
  it("starts from the summary's pair, on its own channel, and reads nothing before the channel speaks", async () => {
    await mount(pair('pair-1'));

    expect(shown()).toBe('pair-1');
    expect(wire.channels).toEqual(['match-orders:m-1']);
    expect(wire.bindings.map(({ spec }) => [spec['table'], spec['filter']])).toEqual([
      ['match_orders', 'match_id=eq.m-1'],
    ]);
    expect(doorReads()).toHaveLength(0);
  });

  it('shows nothing for a summary with no pair, a pair not read, or an API of before slice 5', async () => {
    for (const initial of [null, 'unknown', undefined] as const) {
      await mount(initial);
      expect(shown()).toBe('none');
    }
  });

  it('reads the door once when the channel first says SUBSCRIBED, and draws its pair', async () => {
    await mount(null);
    await say('SUBSCRIBED');

    expect(vi.mocked(apiRequest).mock.calls).toEqual([['https://api.test', DOOR]]);
    expect(shown()).toBe('pair-2');
  });

  it('reads the door once on a change of the bout`s orders, and draws the new pair', async () => {
    await mount(pair('pair-1'));
    await say('SUBSCRIBED');
    answer = pair('pair-3');

    await act(async () => change());

    expect(doorReads()).toHaveLength(2);
    expect(shown()).toBe('pair-3');
  });

  it('on a reconnect reads through the realtime hook only: its poll and its backfill, never its own read again', async () => {
    await mount(null);
    await say('SUBSCRIBED');
    expect(doorReads()).toHaveLength(1);

    await say('CLOSED'); // the hook polls at once
    expect(doorReads()).toHaveLength(2);
    await say('SUBSCRIBED'); // the hook's backfill
    expect(doorReads()).toHaveLength(3);
  });

  it('polls the door while the socket is dead', async () => {
    vi.useFakeTimers();
    await mount(null);
    await say('CHANNEL_ERROR');
    expect(doorReads()).toHaveLength(1);

    await act(async () => vi.advanceTimersByTime(30_000));
    expect(doorReads()).toHaveLength(2);
  });

  // T12-T14 review I-1 (ruling 92's precedent, `bout-poll.ts`): the anonymous channel never
  // carries a hidden bout's rows, so a pair revealed after load reaches a club member's page only
  // through a poll of the door.
  it('a bout hidden from the public: its channel stays silent, so the door is polled', async () => {
    vi.useFakeTimers();
    await mount(null, true, true);
    await say('SUBSCRIBED');
    expect(doorReads()).toHaveLength(1);

    await act(async () => vi.advanceTimersByTime(30_000));
    expect(doorReads()).toHaveLength(2);
    expect(shown()).toBe('pair-2');
  });

  it('a public bout with its socket up is not polled: its changes are pushed', async () => {
    vi.useFakeTimers();
    await mount(null);
    await say('SUBSCRIBED');

    await act(async () => vi.advanceTimersByTime(90_000));
    expect(doorReads()).toHaveLength(1);
  });

  it('a burst of changes while a read is out makes one more read, not one each', async () => {
    let release: () => void = () => {};
    vi.mocked(apiRequest).mockImplementation(
      () =>
        new Promise((resolve) => {
          release = () => resolve({ ok: true, data: { orders: answer } } as never);
        }),
    );
    await mount(null);
    await act(async () => {
      change();
      change();
      change();
    });
    expect(doorReads()).toHaveLength(1);

    await act(async () => release());
    await act(async () => release());

    expect(doorReads()).toHaveLength(2);
  });

  it('opens no channel and reads nothing when the bout is not watched (ended, or no team)', async () => {
    await mount(pair('pair-1'), false);

    expect(wire.channels).toEqual([]);
    expect(doorReads()).toHaveLength(0);
    expect(shown()).toBe('pair-1');
  });
});
