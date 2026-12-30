/**
 * A change of fighter goes to the server (slice 2b, call 2): its door, its 2xx, its 400, the
 * answers that stop the send for every row, and what the inbox's Retry does with it.
 */
import 'fake-indexeddb/auto';
import { onPisteOf } from '@myclash/types/lineups';
import { DEFAULT_SCORING_CONFIG } from '@myclash/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { undoLastEntry } from '../lib/clear-last';
import { tellCallerRefusal } from './caller-refusal';
import { canSendAgain } from './can-send-again';
import { db } from './db';
import { endOfflineDrill, startOfflineDrill } from './drill';
import { readLineupUnion } from './kept-lineups';
import { getRejected } from './outbox';
import { pendingRowsForMatch } from './pending-events';
import { SyncEngine, type SyncState } from './sync';
import { BEN, LYON, PARIS, addLineup, clearAll, keptLineups } from './sync.lineup.fixtures';
import {
  API_URL,
  OFFLINE,
  type Answer,
  addHit,
  heldRows,
  mockServer,
  queued,
  refused,
} from './sync.press.fixtures';

beforeEach(clearAll);
afterEach(endOfflineDrill);

const NOT_A_SIDE = refused(400, 'lineup_not_a_side');

describe('the 2xx of a change of fighter', () => {
  it('posts to the line-up door, keeps the answer and drops the row: no synced row', async () => {
    const row = await addLineup();
    const { calls, bodies } = mockServer();

    await new SyncEngine(API_URL).drain();

    expect(calls).toEqual([`lineups m1 ${LYON} 1 1`]);
    expect(bodies[0]).toMatchObject({ clientUuid: row.clientUuid, rewrites: null });
    expect(await queued()).toEqual([]);
    expect(await db.synced.count()).toBe(0);
    const [kept] = await keptLineups();
    expect(kept).toMatchObject({ teamSlotId: 'slot-anna', clientUuid: row.clientUuid });
    expect(kept?.tappedAt).toBe(row.createdAt);
  });

  it('a merge that throws leaves the row queued, failed; three of them stop no hit behind', async () => {
    await addLineup({}, 'm1');
    await addLineup({ teamId: PARIS, teamName: 'Paris' }, 'm1');
    await addLineup({}, 'm2');
    await addHit('m3');
    vi.spyOn(db.reads, 'put').mockImplementation(() => {
      throw new Error('the store is full');
    });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { calls } = mockServer();
    const engine = new SyncEngine(API_URL);
    const states: SyncState[] = [];
    engine.subscribe((state) => states.push(state));

    await engine.drain();

    expect(calls.at(-1), 'the hit of another bout is sent').toBe('exchanges m3');
    const rows = await db.outbox.orderBy('id').toArray();
    expect(rows.map((row) => [row.kind, row.attempts])).toEqual([
      ['lineup', 1],
      ['lineup', 1],
      ['lineup', 1],
    ]);
    expect(rows[0]?.lastError).toBe('the tablet could not keep the answer');
    expect(states.at(-1)?.status, 'the bar is red over the rows left').toBe('error');
  });

  // T3 review Minor 1: a row with no change in it threw in the send, and the throw read as "no
  // network": three of them ended every pass, and the hits behind them never left.
  it('a damaged row (no change in it) is held at once, never sent, and stops no hit behind', async () => {
    // Three bouts: two damaged rows of one bout would share a turn key, and the second would wait.
    for (const matchId of ['m1', 'm2', 'm4']) {
      const row = await addLineup({}, matchId);
      await db.outbox.update(row.id!, { lineup: undefined });
    }
    await addHit('m3');
    const { calls } = mockServer();

    await new SyncEngine(API_URL).drain();

    expect(calls, 'only the hit is sent').toEqual(['exchanges m3']);
    const held = await getRejected();
    expect(held.map((row) => [row.kind, row.rejectedCode])).toEqual([
      ['lineup', 'lineup_row_damaged'],
      ['lineup', 'lineup_row_damaged'],
      ['lineup', 'lineup_row_damaged'],
    ]);
    expect(await queued()).toEqual([]);
  });

  // T5 report concern 2: a damaged row is damaged again on every send, so Discard is its one way out.
  it('a damaged row offers Discard alone: the bar’s Retry leaves it held', async () => {
    const row = await addLineup();
    await db.outbox.update(row.id!, { lineup: undefined });
    mockServer();
    const engine = new SyncEngine(API_URL);
    await engine.drain();
    const [held] = await getRejected();
    expect(held?.rejectedCode).toBe('lineup_row_damaged');

    expect(canSendAgain(held!)).toBe(false);
    expect(await engine.retryRejected()).toBe(0);
    expect(await getRejected()).toEqual([held]);
    expect(await queued()).toEqual([]);
  });

  // Closing A Minor 2: a damaged row is held with no request made. It says nothing of the network,
  // so it must not reset the count of failures in a row.
  it('a damaged row does not reset the failures in a row: a dead network still ends the send at three', async () => {
    await addHit('m1');
    await addHit('m2');
    const row = await addLineup({}, 'm3');
    await db.outbox.update(row.id!, { lineup: undefined });
    await addHit('m4');
    await addHit('m5');
    const { calls } = mockServer(() => OFFLINE);
    const engine = new SyncEngine(API_URL);
    const states: SyncState[] = [];
    engine.subscribe((state) => states.push(state));

    await engine.drain();

    expect(calls, 'the third failure ends the send').toEqual([
      'exchanges m1',
      'exchanges m2',
      'exchanges m4',
    ]);
    expect(states.at(-1)?.status).toBe('offline');
  });

  it('clears a stale refusal of a press: the door checks the caller too', async () => {
    const engine = new SyncEngine(API_URL);
    const states: SyncState[] = [];
    engine.subscribe((state) => states.push(state));
    tellCallerRefusal('staff_account_disabled');
    await vi.waitFor(() => expect(states.at(-1)?.status).toBe('pin-disabled'));
    await addLineup();
    mockServer();

    await engine.drain();

    expect(states.at(-1)?.status).toBe('idle');
  });
});

describe('a change of fighter refused', () => {
  it('a 400 is held at once: no read of the bout, no second try', async () => {
    await addLineup();
    const { calls } = mockServer(() => NOT_A_SIDE);
    const fetchSpy = vi.mocked(fetch);

    await new SyncEngine(API_URL).drain();

    expect(calls).toEqual([`lineups m1 ${LYON} 1 1`]);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(await heldRows()).toEqual([`lineup ${LYON} 1 1`]);
    const [held] = await getRejected();
    expect(held).toMatchObject({ rejectedCode: 'lineup_not_a_side', sequence: 0 });
  });

  it('lineup_not_a_side keeps its Retry: one the server takes merges it, one it refuses holds it again', async () => {
    await addLineup();
    let answer: Answer | undefined = NOT_A_SIDE;
    mockServer(() => answer);
    const engine = new SyncEngine(API_URL);
    await engine.drain();
    const [held] = await getRejected();
    expect(canSendAgain(held!)).toBe(true);

    await engine.retryRejectedEntry(held!.id!);
    const [again] = await getRejected();
    expect(again).toMatchObject({ kind: 'lineup', rejectedCode: 'lineup_not_a_side' });

    answer = undefined;
    await engine.retryRejectedEntry(again!.id!);
    expect(await getRejected()).toEqual([]);
    expect(await queued()).toEqual([]);
    expect(await keptLineups()).toHaveLength(1);
  });

  // Refresh 3: the bar's Retry puts Anna back with her old time; Ben was tapped after her.
  it('a retried older pick does not name itself over the later one kept', async () => {
    await addLineup({}, 'm1', 0);
    let answer: Answer | undefined = NOT_A_SIDE;
    mockServer(() => answer);
    const engine = new SyncEngine(API_URL);
    await engine.drain();
    answer = undefined;
    await addLineup({ ...BEN }, 'm1', 10);
    await engine.drain();
    expect((await keptLineups())[0]).toMatchObject({ teamSlotId: 'slot-ben' });

    answer = OFFLINE;
    await engine.retryRejected();

    expect(await queued()).toEqual([`lineup ${LYON} 1 1`]);
    const union = await readLineupUnion('m1');
    expect(onPisteOf(union, LYON)).toMatchObject({ teamSlotId: 'slot-ben' });
  });

  it('a 401 stops the send: the row waits, the hit behind it is not sent', async () => {
    await addLineup();
    await addHit('m2');
    const { calls } = mockServer(() => ({ status: 401, body: {} }));
    const engine = new SyncEngine(API_URL);
    const states: SyncState[] = [];
    engine.subscribe((state) => states.push(state));

    await engine.drain();

    expect(calls).toEqual([`lineups m1 ${LYON} 1 1`]);
    expect(await queued()).toEqual([`lineup ${LYON} 1 1`, 'hit']);
    expect(states.at(-1)?.status).toBe('signed-out');
  });

  // Closing A Minor 3: a change shares these two answers with every row. A door of its own for a
  // 503 or a 403 would make it send through read-only mode, or keep sending for a refused caller.
  it('read-only mode stops the send: the row waits, uncounted, and the hit behind it is not sent', async () => {
    await addLineup();
    await addHit('m2');
    const { calls } = mockServer(() => ({ status: 503, body: { code: 'read_only_mode' } }));
    const engine = new SyncEngine(API_URL);
    const states: SyncState[] = [];
    engine.subscribe((state) => states.push(state));

    await engine.drain();

    expect(calls).toEqual([`lineups m1 ${LYON} 1 1`]);
    expect(await queued()).toEqual([`lineup ${LYON} 1 1`, 'hit']);
    expect((await db.outbox.orderBy('id').first())?.attempts).toBe(0);
    expect(await getRejected()).toEqual([]);
    expect(states.at(-1)?.status).toBe('maintenance');
  });

  it('a 403 about the caller stops the send: the row waits, held nowhere', async () => {
    await addLineup();
    await addHit('m2');
    const { calls } = mockServer(() => refused(403, 'account_cannot_score'));
    const engine = new SyncEngine(API_URL);
    const states: SyncState[] = [];
    engine.subscribe((state) => states.push(state));

    await engine.drain();

    expect(calls).toEqual([`lineups m1 ${LYON} 1 1`]);
    expect(await queued()).toEqual([`lineup ${LYON} 1 1`, 'hit']);
    expect(await getRejected()).toEqual([]);
    expect(states.at(-1)?.status).toBe('account-refused');
  });

  it('the drill stops it: nothing reaches the server, the row waits', async () => {
    await addLineup();
    const { calls } = mockServer();
    startOfflineDrill();

    await new SyncEngine(API_URL).drain();

    expect(calls).toEqual([]);
    expect(await queued()).toEqual([`lineup ${LYON} 1 1`]);
  });
});

describe('what the bout’s screen does not do with it', () => {
  it('pending-events draws no line and counts no point for it', async () => {
    const row = await addLineup();
    const pending = pendingRowsForMatch({
      entries: [row],
      config: DEFAULT_SCORING_CONFIG,
      scoringUnit: 'points',
      serverExchanges: [],
      serverPenalties: [],
      serverCorrections: [],
      serverProtests: [],
    });
    expect(pending).toEqual({
      exchanges: [],
      penalties: [],
      corrections: [],
      protests: [],
      unpricedCardUuids: [],
      cardKeys: {},
    });
  });

  it('the undo never takes it back', async () => {
    await addLineup();
    const takeBack = vi.fn();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('[]', { status: 200 })),
    );

    const undone = await undoLastEntry({ apiUrl: API_URL, matchId: 'm1', t: (k) => k, takeBack });

    expect(undone).toEqual({ kind: 'failed', message: null });
    expect(takeBack).not.toHaveBeenCalled();
    expect(await queued()).toEqual([`lineup ${LYON} 1 1`]);
  });
});
