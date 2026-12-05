/**
 * "Start without orders" and the Start (slice 5, ruling 1257, Call 9): the mark queues nothing; the
 * Start that follows queues the skip row before its own row, in ITS transaction (both or neither),
 * and deletes the draft. `queuePress` reaches every Start of every bout (hard rule 3): with no
 * draft its hook writes nothing, and a draft it cannot read does not stop the Start.
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db, type OutboxEntry } from './db';
import { keepOrdersIn } from './kept-orders';
import {
  draftState,
  enterAgain,
  keepFirstOrder,
  markSkip,
  ordersDraftKey,
  type OrdersDraft,
} from './orders-draft';
import { ordersIn } from './orders-store';
import { queuePress } from './press-queue';
import { swapAnswersKey } from './swap-answers';
import { LYON, PARIS, clearAll } from './sync.lineup.fixtures';
import { LYON_ORDER, TEAM_BOUT, pairAnswer, queuedKinds } from './sync.orders.fixtures';
import { AT_TEN, BOUT, addHit } from './sync.press.fixtures';

beforeEach(clearAll);
afterEach(() => vi.restoreAllMocks());

const draftOf = async (matchId = 'm1') =>
  (await db.reads.get(ordersDraftKey(matchId)))?.body as OrdersDraft | undefined;

/** The Start of bout `matchId`, tapped at 10:00 with a network. */
const start = (bout = TEAM_BOUT, matchId = 'm1') =>
  queuePress({ matchId, action: 'start', bout, networkStatus: 'online' }, AT_TEN);

describe('"Start without orders"', () => {
  it('queues nothing; a "Who starts?" closed after it leaves the queue as it was', async () => {
    await addHit('m1');
    const before = await db.outbox.toArray();

    await markSkip('m1');

    expect(await db.outbox.toArray()).toEqual(before);
    expect(await draftState('m1')).toEqual({ state: 'skipping', teamId: null });
  });

  it('the Start after it queues the skip, then the Start, in ONE transaction; the draft goes', async () => {
    await markSkip('m1');
    const opened = vi.spyOn(db, 'transaction');
    const scopes: unknown[] = [];
    const creating = (_key: unknown, _row: unknown, trans: { idbtrans: unknown }) => {
      scopes.push(trans.idbtrans);
    };
    db.outbox.hook('creating', creating);

    await start();

    db.outbox.hook('creating').unsubscribe(creating);
    const [skip, press] = await db.outbox.orderBy('id').toArray();
    expect(skip).toMatchObject({ kind: 'orders', orders: { skip: true }, bout: TEAM_BOUT });
    expect(press).toMatchObject({ kind: 'press', pressAction: 'start' });
    expect(opened).toHaveBeenCalledTimes(1);
    expect(scopes).toHaveLength(2);
    expect(scopes[0]).toBe(scopes[1]);
    expect(await draftOf()).toBeUndefined();
  });

  it('both or neither: a Start whose row cannot be added leaves no skip, and the mark', async () => {
    await markSkip('m1');
    const add = db.outbox.add.bind(db.outbox);
    vi.spyOn(db.outbox, 'add').mockImplementation(((row: OutboxEntry) =>
      row.kind === 'press'
        ? Promise.reject(new Error('the store is full'))
        : add(row)) as typeof db.outbox.add);

    await expect(start()).rejects.toThrow('the store is full');

    expect(await db.outbox.count()).toBe(0);
    expect(await draftState('m1')).toEqual({ state: 'skipping', teamId: null });
  });

  it('then an Order entered: the Start queues no skip', async () => {
    await markSkip('m1');
    await keepFirstOrder('m1', LYON_ORDER);

    await start();

    expect(await queuedKinds()).toEqual(['press']);
    expect(await draftOf()).toBeUndefined();
  });

  it('after "Enter again", keeps the pair set aside until the Start, which follows it again', async () => {
    await keepOrdersIn('m1', pairAnswer('kept'), 1_000);
    await enterAgain('m1', pairAnswer('kept'));

    await markSkip('m1');

    expect((await draftOf())?.replaces).toBe('kept');
    expect(await ordersIn('m1', [LYON, PARIS])).toBeNull();
    await start();
    expect((await ordersIn('m1', [LYON, PARIS]))?.clientUuid).toBe('kept');
  });
});

describe('the Start and the draft', () => {
  it('deletes a hidden first Order, and queues only itself', async () => {
    await keepFirstOrder('m1', LYON_ORDER);

    await start();

    expect(await queuedKinds()).toEqual(['press']);
    expect(await draftOf()).toBeUndefined();
  });

  it.each([
    ['a Fighters’ bout', BOUT],
    ['a team bout with no draft', TEAM_BOUT],
  ])('%s: the hook writes nothing; another bout’s draft stays', async (_name, bout) => {
    await markSkip('m2');
    const added = vi.spyOn(db.outbox, 'add');
    const deleted = vi.spyOn(db.reads, 'delete');

    await start(bout);

    expect(await queuedKinds()).toEqual(['press']);
    expect(added).toHaveBeenCalledTimes(1);
    expect(deleted.mock.calls).toEqual([[swapAnswersKey('m1')]]);
    expect(await draftState('m2')).toEqual({ state: 'skipping', teamId: null });
  });

  it('a draft the tablet cannot read does not stop the Start; the line names the bout only', async () => {
    await keepFirstOrder('m1', LYON_ORDER);
    await markSkip('m1');
    const get = db.reads.get.bind(db.reads);
    vi.spyOn(db.reads, 'get').mockImplementation(((key: string) =>
      key === ordersDraftKey('m1')
        ? Promise.reject(new Error('the store is closed'))
        : get(key)) as typeof db.reads.get);
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    await start();

    expect(await queuedKinds()).toEqual(['press']);
    expect(logged).toHaveBeenCalledTimes(1);
    expect(logged.mock.calls[0]![0]).toBe(
      '[orders] the draft of bout m1 could not be read at its Start',
    );
    expect(JSON.stringify(logged.mock.calls)).not.toMatch(/Chloé|Anna|Ben|slot-|team-lyon/);
  });
});
