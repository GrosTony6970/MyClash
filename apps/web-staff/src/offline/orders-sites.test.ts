/**
 * Held declared orders hold only themselves, and nothing holds them (slice 5, Call 17): one test
 * per reader of `holdsItsBout`, as `lineup-sites.test.ts`. The bout's screen and the inbox are told
 * the same. `BoutOrder` keys the own-turn wait by a change of fighter only, and an "Enter again"
 * pair that was not sent makes its bout's next tap wait (Call 31, as the controller narrowed it).
 */
import 'fake-indexeddb/auto';
import { createTranslator } from '@myclash/i18n/runtime';
import { messages } from '@myclash/i18n/staff';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { boutEntryCount, heldRowNotice } from '../lib/held-hit';
import { syncBarLabel, syncPhaseOf } from '../lib/sync-bar';
import { db, holdsItsBout, type OrdersChange, type RejectedEntry } from './db';
import { getRejected, quarantine } from './outbox';
import {
  boutsBehindHeldRow,
  discardBoutOf,
  freeToSend,
  holdsBack,
  waitingBehind,
} from './press-queue';
import { SyncEngine, type SyncState } from './sync';
import { LYON, addLineup, clearAll } from './sync.lineup.fixtures';
import { PAIR, addOrders, addSkip, heldKinds, queuedKinds } from './sync.orders.fixtures';
import {
  API_URL,
  OFFLINE,
  addHit,
  addPress,
  mockServer,
  refused,
  type Answer,
} from './sync.press.fixtures';

beforeEach(clearAll);

const FAULT: Answer = { status: 500, body: {} };
/** "Enter again": a pair that names the pair it replaces. */
const AGAIN = { ...PAIR, replaces: 'pair-0' };
const en = createTranslator(messages.en);

/** Declared orders of m1, held in the inbox. */
async function heldOrders(): Promise<RejectedEntry> {
  const row = await addOrders();
  await quarantine(row.id!, 'refused', 'orders_already_declared');
  return (await getRejected()).find((held) => held.clientUuid === row.clientUuid)!;
}

/** A hit of m1, held in the inbox. */
async function heldHit(): Promise<RejectedEntry> {
  const id = await addHit('m1');
  const { clientUuid } = (await db.outbox.get(id))!;
  await quarantine(id, 'refused', 'match_locked');
  return (await getRejected()).find((held) => held.clientUuid === clientUuid)!;
}

describe('BoutOrder: declared orders stand apart from their bout’s order', () => {
  it('a pair behind a held hit of its bout is sent', async () => {
    await heldHit();
    await addOrders();
    const { calls } = mockServer();
    await new SyncEngine(API_URL).drain();
    expect(calls).toEqual(['orders m1']);
  });

  it('a hit behind a held pair of its bout is sent, held before the pass or in it', async () => {
    await heldOrders();
    await addOrders();
    await addHit('m1');
    const { calls } = mockServer((call) =>
      call.startsWith('orders') ? refused(409, 'orders_already_declared') : undefined,
    );
    await new SyncEngine(API_URL).drain();
    expect(calls).toEqual(['orders m1', 'exchanges m1']);
    expect(await heldKinds()).toEqual([
      'orders orders_already_declared',
      'orders orders_already_declared',
    ]);
  });

  it('a failed skip, then a pair of the same bout in the same pass: the pair is sent', async () => {
    await addSkip();
    await addOrders();
    const { calls } = mockServer((call, nth) => (nth === 1 ? FAULT : undefined));
    await new SyncEngine(API_URL).drain();
    expect(calls, 'no own-turn wait between two rows of orders').toEqual([
      'orders m1',
      'orders m1',
    ]);
    expect(await queuedKinds()).toEqual(['orders']);
  });

  it('a failed change of fighter still makes the next change of its own turn wait', async () => {
    await addLineup();
    await addLineup({ teamSlotId: 'slot-ben', name: 'Ben' });
    const { calls } = mockServer(() => FAULT);
    await new SyncEngine(API_URL).drain();
    expect(calls).toEqual([`lineups m1 ${LYON} 1 1`]);
  });

  // Only a pair that names `replaces` ("Enter again") is refused after the Start (0301): the Start
  // waits behind it. A first pair is stored after the Start too, and a skip's mark is written
  // whatever the bout's status: the Start does not wait for those.
  it('an "Enter again" pair that meets a 5xx: the Start waits this pass, a hit before it goes; next pass, the pair, then the Start', async () => {
    await addOrders(AGAIN);
    await addHit('m1');
    await addPress('start', 'm1');
    await addHit('m1');
    const first = mockServer((call) => (call === 'orders m1' ? FAULT : undefined));
    const engine = new SyncEngine(API_URL);

    await engine.drain();

    expect(first.calls).toEqual(['orders m1', 'exchanges m1']);
    // The hit behind the Start waits behind it, as behind any press that was not sent.
    expect(await queuedKinds()).toEqual(['orders', 'press', 'exchange']);

    const second = mockServer();
    await engine.drain();

    expect(second.calls).toEqual(['orders m1', 'clock m1 start', 'exchanges m1']);
    expect(await queuedKinds()).toEqual([]);
  });

  it('an "Enter again" pair that meets no network: the Start waits behind it as well', async () => {
    await addOrders(AGAIN);
    await addPress('start', 'm1');
    const { calls } = mockServer((call) => (call === 'orders m1' ? OFFLINE : undefined));
    await new SyncEngine(API_URL).drain();
    expect(calls).toEqual(['orders m1']);
    expect(await queuedKinds()).toEqual(['orders', 'press']);
  });

  it('a first pair that meets a 5xx: the Start goes; next pass, the pair', async () => {
    await addOrders();
    await addPress('start', 'm1');
    const first = mockServer((call) => (call === 'orders m1' ? FAULT : undefined));
    const engine = new SyncEngine(API_URL);

    await engine.drain();

    expect(first.calls).toEqual(['orders m1', 'clock m1 start']);
    expect(await queuedKinds()).toEqual(['orders']);

    const second = mockServer();
    await engine.drain();

    expect(second.calls).toEqual(['orders m1']);
    expect(await queuedKinds()).toEqual([]);
  });

  it('a skip that meets a 5xx: the Start goes', async () => {
    await addSkip();
    await addPress('start', 'm1');
    const { calls } = mockServer((call) => (call === 'orders m1' ? FAULT : undefined));
    await new SyncEngine(API_URL).drain();
    expect(calls).toEqual(['orders m1', 'clock m1 start']);
    expect(await queuedKinds()).toEqual(['orders']);
  });

  // Closing review 2, I-1: one guard decides "pair, skip or neither" on a stored row (`in` throws
  // on a string). A throw in the pass would stop every row behind it, other bouts' hits included.
  it('a row the store holds damaged meets a 5xx: a hit of another bout behind it is sent', async () => {
    await addOrders('x' as unknown as OrdersChange);
    await addHit('m2');
    const { calls } = mockServer((call) => (call === 'orders m1' ? FAULT : undefined));
    await new SyncEngine(API_URL).drain().catch(() => undefined);
    expect(calls).toEqual(['orders m1', 'exchanges m2']);
    expect(await queuedKinds()).toEqual(['orders']);
  });

  it('a row the store holds damaged meets no network: the pass walks on, and the bar settles', async () => {
    await addOrders('x' as unknown as OrdersChange);
    await addHit('m2');
    const { calls } = mockServer(() => OFFLINE);
    const engine = new SyncEngine(API_URL);
    const states: SyncState[] = [];
    engine.subscribe((state) => states.push(state));
    await engine.drain().catch(() => undefined);
    expect(calls).toEqual(['orders m1', 'exchanges m2']);
    expect(states.at(-1)?.status, 'never left on "syncing"').toBe('offline');
  });
});

describe('the inbox’s readers of held orders', () => {
  it('boutsBehindHeldRow: a held pair adds no bout', async () => {
    await heldOrders();
    expect([...(await boutsBehindHeldRow())]).toEqual([]);
  });

  it('waitingBehind and holdsBack: a held pair holds back nothing', async () => {
    const held = await heldOrders();
    await addHit('m1');
    expect(await waitingBehind(held)).toBe(0);
    expect(await holdsBack(held.id!)).toBe(false);
  });

  it('waitingBehind: a queued pair does not wait behind a held hit', async () => {
    const hit = await heldHit();
    await addOrders();
    await addHit('m1');
    expect(await waitingBehind(hit)).toBe(1);
  });

  it('discardBoutOf: a held pair takes only itself', async () => {
    const held = await heldOrders();
    await heldHit();
    await addHit('m1');
    expect(await discardBoutOf(held.id!)).toBe(1);
    expect(await heldKinds()).toEqual(['exchange match_locked']);
    expect(await queuedKinds()).toEqual(['exchange']);
  });

  it('boutEntryCount and "Discard all" of a held hit’s bout leave its orders, held and queued', async () => {
    await heldOrders();
    const hit = await heldHit();
    await addSkip();
    await addHit('m1');
    const count = boutEntryCount(hit, await getRejected(), await waitingBehind(hit));

    expect(count).toBe(2);
    expect(await discardBoutOf(hit.id!)).toBe(count);
    expect(await heldKinds()).toEqual(['orders orders_already_declared']);
    expect(await queuedKinds()).toEqual(['orders']);
  });
});

describe('freeToSend: declared orders are always free', () => {
  it('a bout whose only held row is a pair still counts its rows as free', async () => {
    const held = await heldOrders();
    await addHit('m1');
    expect(await freeToSend([held])).toBe(1);
  });

  it('a queued pair of a bout that holds a held hit is counted free', async () => {
    const hit = await heldHit();
    await addHit('m1');
    await addOrders();
    expect(await freeToSend([hit])).toBe(1);
  });
});

describe('the clock notice of the bout’s screen, and the sync bar', () => {
  it('a held pair alone gives no notice; with a held hit after it, the notice names the hit', async () => {
    const orders = await heldOrders();
    const hit = await heldHit();

    expect(heldRowNotice([orders].find(holdsItsBout), en)).toBeNull();
    expect(heldRowNotice([orders, hit].find(holdsItsBout), en)).toContain(
      en('scoring.clock.entryHeld'),
    );
  });

  it('refuses declared orders at compile time; the notice’s first sentence has no orders case', () => {
    const orders = { kind: 'orders' as const, rejectedReason: 'refused' };
    // @ts-expect-error declared orders hold nothing: no notice is said of them
    heldRowNotice(orders, en);
    const source = readFileSync(join(__dirname, '..', 'lib', 'held-hit.ts'), 'utf8');
    const heldWhat = /\nfunction heldWhat\([\s\S]*?\n}\n/.exec(source)?.[0];
    expect(heldWhat).toContain("case 'protest'");
    expect(heldWhat).not.toContain("case 'orders'");
  });

  it('the engine counts no held pair among the rows that hold their bout: no "match waits"', async () => {
    await heldOrders();
    const engine = new SyncEngine(API_URL);
    const states: SyncState[] = [];
    engine.subscribe((state) => states.push(state));

    await engine.refreshState();

    const state = states.at(-1)!;
    expect(state).toMatchObject({ status: 'error', rejectedCount: 1, heldBoutCount: 0 });
    const phase = syncPhaseOf('online', state.status);
    const label = syncBarLabel(
      phase,
      1,
      en,
      state.pendingCount,
      state.heldPressCount,
      state.heldBoutCount,
    );
    expect(label).not.toContain('WAITS');
    // A sentence true of a held pair: never "a change of fighter was not recorded" alone.
    expect(label).toBe('⚠ A CHANGE OF FIGHTER OR THE ORDERS WERE NOT RECORDED. OPEN REVIEW');
  });

  it('the engine counts a queued pair of a waiting bout as free', async () => {
    await heldHit();
    await addOrders();
    const engine = new SyncEngine(API_URL);
    const states: SyncState[] = [];
    engine.subscribe((state) => states.push(state));

    await engine.refreshState();

    expect(states.at(-1)).toMatchObject({ pendingCount: 1, freeCount: 1 });
  });
});
