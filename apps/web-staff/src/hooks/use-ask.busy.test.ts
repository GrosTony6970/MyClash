// @vitest-environment jsdom
/**
 * The tap is busy from its first line (slice 5, Call 27; review pass 2, MINOR 1): a second Start
 * (the Space key, a second tap) while the first one's read of the pair is still pending asks
 * nothing and presses nothing. The read is held back here (a deferred fake of `ordersIn`, which
 * then reads the real store), and the screen's two real hooks are drawn.
 */
import 'fake-indexeddb/auto';
import { act } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { db } from '../offline/db';
import { keepOrdersIn } from '../offline/kept-orders';
import type * as OrdersStore from '../offline/orders-store';
import { queuePress } from '../offline/press-queue';
import { draw, screen, unmount, until } from '../components/blind-dialog.fixtures';
import { BLIND, BOUT_WORDS, KEPT_PAIR, LYON, PARIS, queueOf } from './blind-orders.fixtures';

const gate = vi.hoisted(() => ({ held: null as Promise<void> | null, reads: 0 }));
vi.mock('../offline/orders-store', async (original) => {
  const real = await original<typeof OrdersStore>();
  const { default: Dexie } = await import('dexie');
  return {
    ...real,
    // The tap's own read only, outside any transaction: a write's transaction never waits.
    ordersIn: (matchId: string, teamIds: readonly string[]) => {
      if (!gate.held || Dexie.currentTransaction) return real.ordersIn(matchId, teamIds);
      gate.reads += 1;
      return gate.held.then(() => real.ordersIn(matchId, teamIds));
    },
  };
});

const START = { kind: 'start' } as const;
const presses = vi.fn(() =>
  queuePress({ matchId: 'm1', action: 'start', bout: BOUT_WORDS, networkStatus: 'offline' }),
);

beforeEach(async () => {
  await Promise.all([db.outbox.clear(), db.reads.clear()]);
  presses.mockClear();
  gate.reads = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.reject(new Error('no network'))),
  );
});
afterEach(async () => {
  gate.held = null;
  await unmount();
  vi.unstubAllGlobals();
});

it('a second Start while the first one’s read is pending: one read, one press', async () => {
  await keepOrdersIn('m1', KEPT_PAIR, 1_000);
  await draw(BLIND);
  let release: () => void = () => undefined;
  gate.held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const ask = screen.picker!.ask;
  await act(async () => {
    void ask(START, presses);
    void ask(START, presses);
  });
  expect(gate.reads, 'the second tap read nothing').toBe(1);
  release();
  await until(() => presses.mock.calls.length > 0 && !screen.picker!.pressing, 'the press');
  gate.held = null;
  await act(async () => new Promise((resolve) => setTimeout(resolve, 50)));
  expect(presses).toHaveBeenCalledTimes(1);
  expect(await queueOf()).toEqual([
    `lineup ${LYON} 1 3 slot-chloe`,
    `lineup ${PARIS} 1 3 slot-zoe`,
    'press start',
  ]);
});
