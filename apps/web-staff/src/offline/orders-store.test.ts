/**
 * The pair this tablet follows for a bout (slice 5, T9; Calls 10, 25, 32): its newest queued pair,
 * else the pair it keeps from the server, each only when its two teams are the bout's two teams
 * now. A skip is no pair, and a held (refused) pair is none (Call 17).
 */
import 'fake-indexeddb/auto';
import type { DeclaredOrders } from '@myclash/types/lineups';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db, type OrdersChange } from './db';
import { keepOrdersIn } from './kept-orders';
import { ordersIn } from './orders-store';
import { quarantine } from './outbox';
import { LYON, PARIS, clearAll } from './sync.lineup.fixtures';
import {
  LYON_ORDER,
  PAIR,
  PARIS_ORDER,
  addOrders,
  addSkip,
  pairAnswer,
} from './sync.orders.fixtures';

beforeEach(clearAll);
afterEach(() => vi.restoreAllMocks());

const NICE = 'team-nice';
const TEAMS = [LYON, PARIS];

/** The server's pair, kept by a read asked at `askedAt`. */
const keep = (orders: DeclaredOrders, askedAt = 1_000) => keepOrdersIn('m1', orders, askedAt);

/** Lyon's Order in another sequence: Anna 1, Ben 2, Chloé 3. */
const SLOT_ORDER = {
  ...LYON_ORDER,
  places: [...LYON_ORDER.places].sort((a, b) => a.position - b.position),
};

describe('ordersIn', () => {
  it('none queued and none kept: null', async () => {
    expect(await ordersIn('m1', TEAMS)).toBeNull();
  });

  it('the kept pair, when its two teams are the bout’s', async () => {
    await keep(pairAnswer('kept'));
    expect(await ordersIn('m1', TEAMS)).toEqual(pairAnswer('kept'));
    expect(await ordersIn('m1', [PARIS, LYON]), 'by team id, not by colour').toEqual(
      pairAnswer('kept'),
    );
  });

  it('a queued pair, as the server will answer it: its id is the row’s, with the names', async () => {
    const row = await addOrders();
    expect(await ordersIn('m1', TEAMS)).toEqual({
      ...pairAnswer(row.clientUuid),
      recordedAt: row.occurredAt,
    });
  });

  it('a queued pair wins over a kept one', async () => {
    await keep(pairAnswer('kept'));
    const row = await addOrders({ teams: [SLOT_ORDER, PARIS_ORDER], replaces: 'kept' });
    const orders = await ordersIn('m1', TEAMS);
    expect(orders?.clientUuid).toBe(row.clientUuid);
    expect(orders?.teams[0]?.places.map((place) => place.position)).toEqual([1, 2, 3]);
  });

  // T9 review P2-1: the server keeps the first pair it receives (ruling 1255). A queued pair that
  // replaces no kept pair meets `orders_already_declared`: it never decides a written number.
  it('a kept pair wins over a queued pair that does not replace it', async () => {
    await keep(pairAnswer('kept'));
    await addOrders({ teams: [SLOT_ORDER, PARIS_ORDER], replaces: null });
    await addOrders({ teams: [SLOT_ORDER, PARIS_ORDER], replaces: 'an-older-pair' });
    expect((await ordersIn('m1', TEAMS))?.clientUuid).toBe('kept');
  });

  it('the newest queued pair of the bout; a pair of another bout is not read', async () => {
    await addOrders();
    const newest = await addOrders({ teams: [SLOT_ORDER, PARIS_ORDER], replaces: null });
    await addOrders(PAIR, 'm2');
    expect((await ordersIn('m1', TEAMS))?.clientUuid).toBe(newest.clientUuid);
  });

  it('a queued skip is no pair: the kept one stands', async () => {
    await keep(pairAnswer('kept'));
    await addSkip();
    expect((await ordersIn('m1', TEAMS))?.clientUuid).toBe('kept');
  });

  it('a queued row the store holds damaged is no pair, and no throw: the kept one stands', async () => {
    await keep(pairAnswer('kept'));
    await addOrders({} as OrdersChange);
    await addOrders({ teams: null, replaces: null } as unknown as OrdersChange);
    expect((await ordersIn('m1', TEAMS))?.clientUuid).toBe('kept');
  });

  // T10 review M-3: `in` throws on a primitive, before any shape guard.
  it.each([
    ['a string', 'teams'],
    ['a number', 7],
  ])(
    'a queued row whose orders are %s is no pair, and no throw: the kept one stands',
    async (_, orders) => {
      await keep(pairAnswer('kept'));
      await addOrders(orders as unknown as OrdersChange);
      expect((await ordersIn('m1', TEAMS))?.clientUuid).toBe('kept');
    },
  );

  // T9 review P2-3: these reads run at every Start, round Start, "Change fighter" and swap due of a
  // team bout; a throw there makes the press 'not_saved'. A damaged shape is no pair.
  const lyonWith = (places: unknown) => ({ ...LYON_ORDER, places });
  const NO_POSITION = [{ teamSlotId: 'slot-anna', name: 'Anna' }];
  it.each([
    ['a null team', [null, PARIS_ORDER]],
    ['places that are no array', [lyonWith('slot-anna'), PARIS_ORDER]],
    ['a place with no number', [lyonWith(NO_POSITION), PARIS_ORDER]],
  ])('a queued pair with %s is no pair, and no throw', async (_shape, teams) => {
    await addOrders({ teams, replaces: null } as unknown as OrdersChange);
    expect(await ordersIn('m1', TEAMS)).toBeNull();
  });

  it.each([
    ['no teams', { clientUuid: 'kept' }],
    ['a null team', { ...pairAnswer('kept'), teams: [null, pairAnswer('kept').teams[1]] }],
    ['places that are no array', { ...pairAnswer('kept'), teams: [lyonWith(null), PARIS_ORDER] }],
    [
      'a place with no number',
      { ...pairAnswer('kept'), teams: [lyonWith(NO_POSITION), PARIS_ORDER] },
    ],
  ])('a kept pair with %s is none, and no throw', async (_shape, body) => {
    await keep(body as unknown as DeclaredOrders);
    expect(await ordersIn('m1', TEAMS)).toBeNull();
  });

  it('a held pair is none: refused, it never comes back (Call 17)', async () => {
    await keep(pairAnswer('kept'));
    const row = await addOrders();
    await quarantine(row.id!, 'refused', 'orders_already_declared');
    expect((await ordersIn('m1', TEAMS))?.clientUuid).toBe('kept');
  });

  it('a queued pair of another team (a re-fill since) is not used: the kept one stands', async () => {
    await keep({
      ...pairAnswer('kept-nice'),
      teams: [pairAnswer('x').teams[0]!, { teamId: NICE, places: [] }],
    });
    await addOrders();
    expect((await ordersIn('m1', [LYON, NICE]))?.clientUuid).toBe('kept-nice');
  });

  it('a kept pair of another team is not used', async () => {
    await keep(pairAnswer('kept'));
    expect(await ordersIn('m1', [LYON, NICE])).toBeNull();
  });

  it('reads the queue and the kept pair in one read transaction', async () => {
    const transaction = vi.spyOn(db, 'transaction');
    await ordersIn('m1', TEAMS);
    expect(transaction).toHaveBeenCalledTimes(1);
    expect(transaction.mock.calls[0]!.slice(0, 3)).toEqual(['r', db.outbox, db.reads]);
  });
});
