/**
 * "Nothing leaves the tablet until both are entered" (slice 5, design `:1262`, Call 26), asserted
 * literally on the entry path: the first Order makes no request at all, queues no row of its bout,
 * moves no count, no bar and no inbox line, and a send that runs meanwhile sends nothing of it. Its
 * names live in the draft row and nowhere else on the tablet. The second Order queues the pair.
 *
 * The pad has no React test setup: React's two hooks are stood in for here, so `usePendingOutbox`'s
 * own code runs (its effect at once, its state written to `shown`), as `usePendingOutbox.test.ts`.
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { usePendingOutbox, type PendingOutbox } from '../hooks/usePendingOutbox';
import { db } from './db';
import { keepFirstOrder, ordersDraftKey, queuePair } from './orders-draft';
import { getRejected } from './outbox';
import { SyncEngine, type SyncState } from './sync';
import { clearAll } from './sync.lineup.fixtures';
import { LYON_ORDER, PARIS_ORDER, TEAM_BOUT } from './sync.orders.fixtures';
import { API_URL, addHit, mockServer } from './sync.press.fixtures';

const shown: PendingOutbox[] = [];

vi.mock('react', async (actual) => ({
  ...(await actual<Record<string, unknown>>()),
  useState: <T>(first: T) => [first, (next: T) => shown.push(next as PendingOutbox)],
  useEffect: (effect: () => void) => {
    effect();
  },
}));

beforeEach(async () => {
  await clearAll();
  shown.length = 0;
});
afterEach(() => vi.unstubAllGlobals());

/** Lyon's names and Slot rows: the first Order's, which must stay in its row. */
const FIRST_ORDER = /Chloé|Anna|Ben|slot-chloe|slot-anna|slot-ben/;

/** What the bout's screen counts as queued for it (`usePendingOutbox`, the sync bar's rows). */
async function pendingOf(matchId: string): Promise<number> {
  shown.length = 0;
  // eslint-disable-next-line react-hooks/rules-of-hooks -- React is stood in for: a plain call
  usePendingOutbox(matchId, 0, 0, 0);
  await vi.waitFor(() => expect(shown).toHaveLength(1));
  return shown[0]!.entries.length;
}

/** What the engine says to the bar, read again from the tablet as the inbox asks it. */
async function stateOf(engine: SyncEngine): Promise<SyncState | undefined> {
  const states: SyncState[] = [];
  const off = engine.subscribe((state) => states.push(state));
  await engine.refreshState();
  off();
  return states.at(-1);
}

/** Every row the tablet stores, but the draft's. */
async function everythingBut(path: string): Promise<string> {
  const [outbox, rejected, synced, undone, reads] = await Promise.all([
    db.outbox.toArray(),
    db.rejected.toArray(),
    db.synced.toArray(),
    db.undone.toArray(),
    db.reads.toArray(),
  ]);
  const others = reads.filter((row) => row.path !== path);
  return JSON.stringify([outbox, rejected, synced, undone, others]);
}

describe('the first Order stays on the tablet', () => {
  it('makes no request, queues no row, moves no count, bar or inbox, and a send takes none of it', async () => {
    await addHit('m2');
    const { calls, bodies } = mockServer();
    const engine = new SyncEngine(API_URL);
    const pending = await pendingOf('m1');
    const state = await stateOf(engine);

    expect(await keepFirstOrder('m1', LYON_ORDER), 'answers nothing of the names').toBe('kept');

    expect(fetch, 'the entry path made no request at all').not.toHaveBeenCalled();
    expect(await db.outbox.where('matchId').equals('m1').count()).toBe(0);
    expect(await pendingOf('m1')).toBe(pending);
    expect(await stateOf(engine), 'the sync bar reads the same state').toEqual(state);
    expect(await getRejected(), 'the inbox lists nothing').toEqual([]);

    engine.sendBehind();
    await vi.waitFor(() => expect(engine.isDraining()).toBe(false));

    expect(calls, 'the send ran, and sent the other bout’s hit only').toEqual(['exchanges m2']);
    const urls = vi.mocked(fetch).mock.calls.map(([url]) => String(url));
    expect(urls.filter((url) => url.includes('/m1/'))).toEqual([]);
    expect(JSON.stringify(bodies)).not.toMatch(FIRST_ORDER);
    expect(await everythingBut(ordersDraftKey('m1')), 'its names are in its row only').not.toMatch(
      FIRST_ORDER,
    );
    expect(JSON.stringify(await db.reads.get(ordersDraftKey('m1')))).toMatch(/slot-chloe/);
  });

  it('the second Order queues the pair as one row, deletes the draft, and only a send posts it', async () => {
    const { calls } = mockServer();
    await keepFirstOrder('m1', LYON_ORDER);

    const pair = await queuePair('m1', TEAM_BOUT, PARIS_ORDER);

    const rows = await db.outbox.where('matchId').equals('m1').toArray();
    expect(rows.map((row) => row.kind)).toEqual(['orders']);
    expect(rows[0]!.orders).toEqual({ teams: [LYON_ORDER, PARIS_ORDER], replaces: null });
    expect(pair).toMatchObject({ clientUuid: rows[0]!.clientUuid });
    expect(await db.reads.get(ordersDraftKey('m1'))).toBeUndefined();
    expect(fetch).not.toHaveBeenCalled();

    await new SyncEngine(API_URL).drain();

    expect(calls).toEqual(['orders m1']);
  });
});
