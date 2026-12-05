/**
 * Declared orders go to the server (slice 5): the body, the 2xx kept by the time its answer
 * arrived (Call 23), the refusals held Discard only (Call 17), and the answers that are no verdict.
 */
import 'fake-indexeddb/auto';
import type { Transaction } from 'dexie';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { canSendAgain } from './can-send-again';
import { db, type OrdersChange } from './db';
import { endOfflineDrill, startOfflineDrill } from './drill';
import { keepOrdersIn } from './kept-orders';
import { getRejected, requeueRejected } from './outbox';
import { SyncEngine, type SyncState } from './sync';
import { LYON, PARIS, clearAll } from './sync.lineup.fixtures';
import {
  PAIR,
  addOrders,
  addSkip,
  heldKinds,
  keptOrders,
  ordersTaken,
  pairAnswer,
  queuedKinds,
} from './sync.orders.fixtures';
import { API_URL, OFFLINE, addHit, mockServer, refused, type Answer } from './sync.press.fixtures';

beforeEach(clearAll);
afterEach(() => {
  endOfflineDrill();
  vi.useRealTimers();
});

const FAULT: Answer = { status: 500, body: { message: 'Internal server error' } };

async function drainWatched(): Promise<SyncState[]> {
  const engine = new SyncEngine(API_URL);
  const states: SyncState[] = [];
  engine.subscribe((state) => states.push(state));
  await engine.drain();
  return states;
}

describe('the body of declared orders', () => {
  it('posts each place’s number and Slot row, no name and no tap time; no replaced pair is null', async () => {
    const row = await addOrders();
    const { calls, bodies } = mockServer();

    await new SyncEngine(API_URL).drain();

    expect(calls).toEqual(['orders m1']);
    expect(bodies[0]).toEqual({
      clientUuid: row.clientUuid,
      teams: [
        {
          teamId: LYON,
          places: [
            { position: 3, teamSlotId: 'slot-chloe' },
            { position: 1, teamSlotId: 'slot-anna' },
            { position: 2, teamSlotId: 'slot-ben' },
          ],
        },
        {
          teamId: PARIS,
          places: [
            { position: 1, teamSlotId: 'slot-marc' },
            { position: 2, teamSlotId: null },
            { position: 3, teamSlotId: 'slot-olga' },
          ],
        },
      ],
      skip: null,
      replaces: null,
    });
  });

  it('names the pair it replaces ("Enter again")', async () => {
    const row = await addOrders({ ...PAIR, replaces: 'pair-0' });
    const { bodies } = mockServer();
    await new SyncEngine(API_URL).drain();
    expect(bodies[0]).toMatchObject({ clientUuid: row.clientUuid, skip: null, replaces: 'pair-0' });
  });

  it('a skip says skip alone', async () => {
    const row = await addSkip();
    const { bodies } = mockServer();
    await new SyncEngine(API_URL).drain();
    expect(bodies).toEqual([
      { clientUuid: row.clientUuid, teams: null, skip: true, replaces: null },
    ]);
  });

  it.each([
    ['no orders', undefined],
    ['orders with no teams', {} as OrdersChange],
  ])(
    'a damaged row (%s) sends what it holds, meets the 400 and is held: never "no network"',
    async (_, orders) => {
      const row = await addOrders();
      await db.outbox.update(row.id!, { orders });
      expect((await db.outbox.get(row.id!))?.orders).toEqual(orders);
      const { bodies } = mockServer(() => refused(400, 'BAD_REQUEST'));

      const states = await drainWatched();

      expect(bodies).toEqual([
        { clientUuid: row.clientUuid, teams: null, skip: null, replaces: null },
      ]);
      expect(await heldKinds()).toEqual(['orders BAD_REQUEST']);
      expect(states.map((state) => state.status)).not.toContain('offline');
    },
  );
});

describe('the 2xx of declared orders', () => {
  const T0 = Date.parse('2026-10-10T11:00:00.000Z');

  /** The server takes the pair; the answer arrives one second after the send left. */
  async function sendTaken(during?: () => void) {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(T0);
    const row = await addOrders();
    const { calls } = mockServer(() => {
      vi.setSystemTime(T0 + 500);
      during?.();
      vi.setSystemTime(T0 + 1000);
      return ordersTaken(pairAnswer(row.clientUuid));
    });
    await new SyncEngine(API_URL).drain();
    return { row, calls };
  }

  it('keeps the answer’s pair with the time it arrived, and drops the row: no synced row', async () => {
    const { row } = await sendTaken();

    expect(await keptOrders()).toEqual({
      path: 'orders/m1',
      body: pairAnswer(row.clientUuid),
      fetchedAt: T0 + 1000,
    });
    expect(await queuedKinds()).toEqual([]);
    expect(await db.synced.count()).toBe(0);
  });

  it('keeps the pair and drops the row in ONE transaction: a read sees one or the other', async () => {
    const seen: { what: string; trans: unknown }[] = [];
    const kept = (_key: unknown, _row: unknown, trans: Transaction) => {
      seen.push({ what: 'pair kept', trans: trans.idbtrans });
    };
    const dropped = (_key: unknown, _row: unknown, trans: Transaction) => {
      seen.push({ what: 'row dropped', trans: trans.idbtrans });
    };
    db.reads.hook('creating', kept);
    db.outbox.hook('deleting', dropped);
    try {
      await sendTaken();
    } finally {
      db.reads.hook('creating').unsubscribe(kept);
      db.outbox.hook('deleting').unsubscribe(dropped);
    }

    expect(seen.map((one) => one.what)).toEqual(['pair kept', 'row dropped']);
    expect(seen[0]!.trans).toBe(seen[1]!.trans);
  });

  it('a summary asked before the send, that lands after it, does not erase the sent pair', async () => {
    const { row } = await sendTaken();
    await keepOrdersIn('m1', null, T0 - 1);
    expect((await keptOrders())?.body).toEqual(pairAnswer(row.clientUuid));
  });

  it('a summary asked DURING the send (before its answer arrived), that lands after it, does not erase it', async () => {
    let askedDuring = 0;
    const { row } = await sendTaken(() => {
      askedDuring = Date.now();
    });
    expect(askedDuring).toBe(T0 + 500);
    await keepOrdersIn('m1', null, askedDuring);
    expect((await keptOrders())?.body).toEqual(pairAnswer(row.clientUuid));
  });

  it('a read asked after the answer arrived says what the server holds now: its null erases', async () => {
    await sendTaken();
    await keepOrdersIn('m1', null, T0 + 2000);
    expect((await keptOrders())?.body).toBeNull();
  });

  it('a skip answered with no pair keeps that null over a pair read before it', async () => {
    await keepOrdersIn('m1', pairAnswer('another-tablet'), Date.now() - 1000);
    await addSkip();
    mockServer(() => ordersTaken(null));
    await new SyncEngine(API_URL).drain();
    expect((await keptOrders())?.body).toBeNull();
    expect(await queuedKinds()).toEqual([]);
  });
});

describe('refused declared orders: held with their code, Discard only', () => {
  const REFUSALS: [string, number][] = [
    ['orders_already_declared', 409],
    ['orders_bout_started', 409],
    ['orders_not_a_side', 400],
    ['orders_incomplete', 400],
  ];

  it.each(REFUSALS)('%s is held with its code', async (code, status) => {
    await addOrders();
    mockServer(() => refused(status, code));
    await new SyncEngine(API_URL).drain();
    expect(await heldKinds()).toEqual([`orders ${code}`]);
    expect(await queuedKinds()).toEqual([]);
  });

  it('every refused row offers Discard only, and the bar’s Retry leaves it held', async () => {
    const codes = [...REFUSALS.map(([code]) => code), 'match_locked', 'database_refused'];
    for (const code of codes) await addOrders(undefined, `m-${code}`);
    mockServer((call) =>
      refused(
        400,
        codes.find((code) => call.endsWith(code))!,
      ),
    );
    await new SyncEngine(API_URL).drain();
    const held = await getRejected();
    expect(held).toHaveLength(codes.length);

    expect(held.map(canSendAgain)).toEqual(codes.map(() => false));
    expect(await requeueRejected()).toBe(0);
    expect(await getRejected()).toHaveLength(codes.length);
    expect(await queuedKinds()).toEqual([]);
  });

  it('a 404 coded match_not_found is held: the bout is gone', async () => {
    await addOrders();
    mockServer(() => refused(404, 'match_not_found'));
    await new SyncEngine(API_URL).drain();
    expect(await heldKinds()).toEqual(['orders match_not_found']);
  });

  it('a 404 with no code is no verdict (an old API): it stays queued, sent again with its id', async () => {
    const row = await addOrders();
    const { bodies } = mockServer(() => ({ status: 404, body: { message: 'Not Found' } }));
    const engine = new SyncEngine(API_URL);

    await engine.drain();
    await engine.drain();

    expect(await getRejected()).toEqual([]);
    expect((await db.outbox.get(row.id!))?.attempts).toBe(2);
    expect(bodies.map((body) => body['clientUuid'])).toEqual([row.clientUuid, row.clientUuid]);
  });
});

describe('a fault of the orders door never stops the queue', () => {
  it('three rows answered 500 stay queued with their ids; the hit behind goes; the bar is red', async () => {
    await addOrders(undefined, 'm1');
    await addSkip('m2');
    await addOrders(undefined, 'm3');
    await addHit('m4');
    const before = (await db.outbox.toArray()).map((row) => row.clientUuid);
    const { calls } = mockServer((call) => (call.startsWith('orders') ? FAULT : undefined));

    const states = await drainWatched();

    expect(calls).toEqual(['orders m1', 'orders m2', 'orders m3', 'exchanges m4']);
    expect((await db.outbox.toArray()).map((row) => row.clientUuid)).toEqual(before.slice(0, 3));
    expect(await getRejected()).toEqual([]);
    expect(states.at(-1)?.status).toBe('error');
  });

  it('a dead network is everybody’s: three rows that meet none end the send', async () => {
    await addOrders(undefined, 'm1');
    await addOrders(undefined, 'm2');
    await addOrders(undefined, 'm3');
    await addHit('m4');
    const { calls } = mockServer((call) => (call.startsWith('orders') ? OFFLINE : undefined));

    const states = await drainWatched();

    expect(calls).toEqual(['orders m1', 'orders m2', 'orders m3']);
    expect(states.at(-1)?.status).toBe('offline');
  });

  it('the drill stops it: nothing reaches the server, the row waits', async () => {
    await addOrders();
    const { calls } = mockServer();
    startOfflineDrill();

    await new SyncEngine(API_URL).drain();

    expect(calls).toEqual([]);
    expect(await queuedKinds()).toEqual(['orders']);
  });
});
