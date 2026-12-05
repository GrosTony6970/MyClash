/**
 * The half pair on the tablet (slice 5, ruling 1254; Calls 10, 13, 15, 16): kept hidden in its
 * draft row, one step per transaction, two tabs of one pad reading before they write. "Enter
 * again" sets the shown pair aside until the next pair names it. A draft of a drill dies with it.
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db, type OrdersChange } from './db';
import { endOfflineDrill, startOfflineDrill } from './drill';
import { forgetBout } from './kept-bout';
import { keepOrdersIn } from './kept-orders';
import {
  draftState,
  enterAgain,
  keepFirstOrder,
  ordersDraftKey,
  queuePair,
  type OrdersDraft,
} from './orders-draft';
import { ordersBody } from './orders-send';
import { ordersIn } from './orders-store';
import { LYON, PARIS, clearAll } from './sync.lineup.fixtures';
import {
  LYON_ORDER,
  PARIS_ORDER,
  TEAM_BOUT,
  addOrders,
  addSkip,
  pairAnswer,
  queuedKinds,
} from './sync.orders.fixtures';

beforeEach(clearAll);
afterEach(() => {
  endOfflineDrill();
  vi.useRealTimers();
});

const TEAMS = [LYON, PARIS];
const draftOf = async (matchId = 'm1') =>
  (await db.reads.get(ordersDraftKey(matchId)))?.body as OrdersDraft | undefined;
const ordersRows = async () =>
  (await db.outbox.orderBy('id').toArray()).filter((row) => row.kind === 'orders');

/** Lyon's Order on a second tab: Anna, Ben, Chloé. */
const OTHER_TAB = {
  ...LYON_ORDER,
  places: [...LYON_ORDER.places].sort((a, b) => a.position - b.position),
};

describe('two tabs of one pad (Call 16)', () => {
  it('a second tab’s first Order is "taken": the first draft is unchanged', async () => {
    await keepFirstOrder('m1', LYON_ORDER);
    const first = await draftOf();

    expect(await keepFirstOrder('m1', OTHER_TAB)).toBe('taken');

    expect(await draftOf()).toEqual(first);
    expect(first?.first).toEqual(LYON_ORDER);
  });

  it('a second Order with no draft is "gone": nothing is written', async () => {
    expect(await queuePair('m1', TEAM_BOUT, PARIS_ORDER)).toBe('gone');
    expect(await db.outbox.count()).toBe(0);
    expect(await draftOf()).toBeUndefined();
  });

  it('a second Order of the draft’s own team is "same_team": no row, the draft kept', async () => {
    await keepFirstOrder('m1', LYON_ORDER);

    expect(await queuePair('m1', TEAM_BOUT, OTHER_TAB)).toBe('same_team');

    expect(await db.outbox.count()).toBe(0);
    expect((await draftOf())?.first).toEqual(LYON_ORDER);
  });

  it('the pair is the draft’s Order and the second, answered as queued, for the reveal', async () => {
    await keepFirstOrder('m1', LYON_ORDER);

    const answer = await queuePair('m1', TEAM_BOUT, PARIS_ORDER);

    const [row] = await ordersRows();
    expect(row).toMatchObject({ matchId: 'm1', bout: TEAM_BOUT, sequence: 0, attempts: 0 });
    expect(answer).toEqual(await ordersIn('m1', TEAMS));
    expect(answer).toMatchObject({ clientUuid: row!.clientUuid });
  });
});

describe('draftState', () => {
  it('answers the draft’s team id, never a name; none without a draft', async () => {
    expect(await draftState('m1')).toEqual({ state: 'none', teamId: null });
    await keepFirstOrder('m1', PARIS_ORDER);

    const state = await draftState('m1');

    expect(state).toEqual({ state: 'hidden', teamId: PARIS });
    expect(JSON.stringify(state)).not.toMatch(/Marc|Olga|slot-marc|slot-olga|Paris"/);
  });
});

describe('"Enter again" (ruling 1253, Call 10)', () => {
  it('deletes this tablet’s queued pair, keeps the skip, and the next pair names it', async () => {
    await keepFirstOrder('m1', LYON_ORDER);
    const shown = await queuePair('m1', TEAM_BOUT, PARIS_ORDER);
    if (typeof shown === 'string') throw new Error(shown);
    await addSkip();
    await queuePairOn('m2');

    await enterAgain('m1', shown);

    expect(await queuedKinds()).toEqual(['orders', 'orders']);
    expect((await ordersRows()).map((row) => row.matchId)).toEqual(['m1', 'm2']);
    expect(await draftState('m1')).toEqual({ state: 'replacing', teamId: null });
    await keepFirstOrder('m1', LYON_ORDER);
    await queuePair('m1', TEAM_BOUT, PARIS_ORDER);
    const next = (await ordersRows()).at(-1);
    expect(next?.orders).toMatchObject({ replaces: shown.clientUuid });
  });

  it('sets the kept pair aside until the next pair, which names it; a newer kept pair is used', async () => {
    await keepOrdersIn('m1', pairAnswer('kept'), 1_000);

    await enterAgain('m1', pairAnswer('kept'));

    expect(await ordersIn('m1', TEAMS), 'set aside').toBeNull();
    await keepFirstOrder('m1', LYON_ORDER);
    expect(await ordersIn('m1', TEAMS), 'still aside behind the first Order').toBeNull();
    await queuePair('m1', TEAM_BOUT, PARIS_ORDER);
    const [row] = await ordersRows();
    expect(row?.orders).toMatchObject({ replaces: 'kept' });
    expect((await ordersIn('m1', TEAMS))?.clientUuid).toBe(row!.clientUuid);
  });

  // T10 review I-1: the first new pair is never sent, so the second must name the kept pair.
  it('"Enter again" twice over a kept pair, the first new pair unsent: the second names the kept one', async () => {
    await keepOrdersIn('m1', pairAnswer('kept'), 1_000);
    await enterAgain('m1', pairAnswer('kept'));
    await keepFirstOrder('m1', LYON_ORDER);
    const first = await queuePair('m1', TEAM_BOUT, PARIS_ORDER);
    if (typeof first === 'string') throw new Error(first);
    expect((await ordersIn('m1', TEAMS))?.clientUuid).toBe(first.clientUuid);

    await enterAgain('m1', first);
    expect(await ordersIn('m1', TEAMS), 'replacing: the kept pair stays aside').toBeNull();
    await keepFirstOrder('m1', LYON_ORDER);
    const second = await queuePair('m1', TEAM_BOUT, PARIS_ORDER);
    if (typeof second === 'string') throw new Error(second);

    const rows = await ordersRows();
    expect(rows.map((row) => row.clientUuid)).toEqual([second.clientUuid]);
    expect(ordersBody(rows[0]!).replaces, 'it posts replaces = the kept pair').toBe('kept');
    expect((await ordersIn('m1', TEAMS))?.clientUuid).toBe(second.clientUuid);
  });

  // T10 review M-3: `in` throws on a primitive. A damaged row is no skip: it goes with the pairs.
  it('a queued row whose orders are a string or a number: no throw, and it leaves', async () => {
    await addOrders('skip' as unknown as OrdersChange);
    await addOrders(7 as unknown as OrdersChange);
    await addSkip();

    await enterAgain('m1', pairAnswer('kept'));

    expect((await ordersRows()).map((row) => row.orders)).toEqual([{ skip: true }]);
    expect(await draftState('m1')).toEqual({ state: 'replacing', teamId: null });
  });

  it('a newer pair kept from the server is not set aside', async () => {
    await keepOrdersIn('m1', pairAnswer('kept'), 1_000);
    await enterAgain('m1', pairAnswer('kept'));

    await keepOrdersIn('m1', pairAnswer('newer'), 2_000);

    expect((await ordersIn('m1', TEAMS))?.clientUuid).toBe('newer');
  });
});

describe('a draft of a drill (Call 13)', () => {
  it('read after its drill ran out: deleted, and none', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(10_000);
    startOfflineDrill();
    await keepFirstOrder('m1', LYON_ORDER);
    expect(await draftState('m1'), 'read in its drill').toMatchObject({ state: 'hidden' });

    vi.setSystemTime(10_000 + 120_001);

    expect(await draftState('m1')).toEqual({ state: 'none', teamId: null });
    expect(await draftOf()).toBeUndefined();
  });

  it('read after its drill was ended early, or with another drill since: deleted', async () => {
    startOfflineDrill();
    await keepFirstOrder('m1', LYON_ORDER);
    endOfflineDrill();
    startOfflineDrill(Date.now() + 5);

    expect(await draftState('m1')).toEqual({ state: 'none', teamId: null });
    expect(await draftOf()).toBeUndefined();
  });

  it('a draft of no drill survives a drill and time', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(10_000);
    await keepFirstOrder('m1', LYON_ORDER);
    startOfflineDrill();
    endOfflineDrill();
    vi.setSystemTime(10_000 + 86_400_000);

    expect(await draftState('m1')).toEqual({ state: 'hidden', teamId: LYON });
    expect((await draftOf())?.drillEndsAt).toBeNull();
  });
});

describe('the draft is forgotten with its bout', () => {
  it('forgetBout deletes it; another bout’s stays', async () => {
    await keepFirstOrder('m1', LYON_ORDER);
    await keepFirstOrder('m2', LYON_ORDER);

    await forgetBout('m1');

    expect(await draftOf('m1')).toBeUndefined();
    expect(await draftOf('m2')).toBeDefined();
  });
});

/** Bout `matchId`'s pair, queued through its draft. */
async function queuePairOn(matchId: string) {
  await keepFirstOrder(matchId, LYON_ORDER);
  return queuePair(matchId, TEAM_BOUT, PARIS_ORDER);
}
