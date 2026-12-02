/**
 * A hit, a card and a protest take who is on at the tap (slice 2b, call 6). Who is on is read
 * where the row is added (`enqueue`), from the kept line-ups and the queued changes of fighter in
 * the same transaction: never from the screen, which may not have drawn a change yet.
 *
 * Lyon (red: Anna, Ben, Reserve Chloé) fights Paris (blue). A stamp is `{ teamSlotId, position }`
 * and nothing else; with no stamp the row carries no stamp key at all.
 */
import 'fake-indexeddb/auto';
import type { LineupRow } from '@myclash/types/lineups';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { queueCard } from './card-queue';
import { db, type OutboxEntry } from './db';
import { keepList } from './kept-bout';
import { enqueue } from './outbox';
import { queueProtest } from './protest-queue';
import { SyncEngine } from './sync';
import {
  ANNA,
  BEN,
  CHLOE,
  LYON,
  PARIS,
  addLineup,
  clearAll,
  keptLineups,
} from './sync.lineup.fixtures';
import {
  API_URL,
  AT_TEN,
  BOUT,
  OFFLINE,
  mockServer,
  refused,
  type Answer,
} from './sync.press.fixtures';

beforeEach(clearAll);
// The transaction spy passes through, but it must not live on into the next tests.
afterEach(() => vi.restoreAllMocks());

const SIDES = { red: LYON, blue: PARIS };
const MARC = { position: 2, teamSlotId: 'slot-marc', name: 'Marc' };

/** A clean hit of bout m1 by red, a minute after 10:00, and its row in the queue. `null`: no `sides`. */
async function hit(sides: { red: string | null; blue: string | null } | null = SIDES) {
  const id = await enqueue({
    clientUuid: crypto.randomUUID(),
    matchId: 'm1',
    sequence: 1,
    type: 'clean',
    occurredAt: new Date(AT_TEN.wall + 60_000).toISOString(),
    firstStrikerColor: 'red',
    firstStrikeValue: 1,
    bout: BOUT,
    ...(sides ? { sides } : {}),
  });
  return (await db.outbox.get(id))!;
}

/** A row the server listed for Lyon: Anna in turn 1, unless `over` says otherwise. */
const listed = (over: Partial<LineupRow> = {}): LineupRow => ({
  id: 'lu-1',
  teamId: LYON,
  turn: 1,
  ...ANNA,
  removed: false,
  occurredAt: '2026-10-10T10:00:00.000Z',
  recordedAt: '2026-10-10T10:00:00.000Z',
  voided: false,
  ...over,
});

const noStamp = (row: OutboxEntry) =>
  ['redStamp', 'blueStamp', 'stamp'].filter((key) => Object.hasOwn(row, key));

describe('a hit takes who is on at the tap', () => {
  it('right behind a Change fighter the screen has not drawn: the new Fighter, in one transaction', async () => {
    await keepList('m1', 'lineups', [listed()]);
    await addLineup({ turn: 2, ...BEN }, 'm1', 30);
    const transaction = vi.spyOn(db, 'transaction');

    const row = await hit();

    expect(row.redStamp).toEqual({ teamSlotId: 'slot-ben', position: 1 });
    expect(transaction).toHaveBeenCalledTimes(1);
    const [mode, ...tables] = transaction.mock.calls[0]!;
    expect(mode).toBe('rw');
    expect(tables).toEqual(expect.arrayContaining([db.outbox, db.synced, db.reads]));
  });

  it('with the line-up sent and kept: the kept one', async () => {
    await addLineup({ ...BEN });
    mockServer();
    await new SyncEngine(API_URL).drain();
    expect(await db.outbox.count()).toBe(0);

    expect((await hit()).redStamp).toEqual({ teamSlotId: 'slot-ben', position: 1 });
  });

  // Refresh 3: Anna's "Who starts?" is held, Ben is picked and kept; the bar's Retry puts Anna back
  // in the queue with her old time, and no network answers it.
  it('with an older pick of the same turn put back by a Retry: the kept, later one', async () => {
    await addLineup({}, 'm1', 0);
    let answer: Answer | undefined = refused(400, 'lineup_not_a_side');
    mockServer(() => answer);
    const engine = new SyncEngine(API_URL);
    await engine.drain();
    answer = undefined;
    await addLineup({ ...BEN }, 'm1', 10);
    await engine.drain();
    answer = OFFLINE;
    await engine.retryRejected();
    expect((await db.outbox.toArray()).map((row) => row.lineup?.teamSlotId)).toEqual(['slot-anna']);

    expect((await hit()).redStamp).toEqual({ teamSlotId: 'slot-ben', position: 1 });
  });

  // Pass-1 MAJOR 2, end to end: Anna is sent; the official fixes her to Chloé before any hit (one
  // turn, `rewrites`); a list read asked before Chloé's send lands after its answer, with Anna.
  it('after a same-turn rewrite was sent and a stale read landed after it: the new Fighter', async () => {
    const anna = await addLineup();
    mockServer();
    const engine = new SyncEngine(API_URL);
    await engine.drain();
    const [annaKept] = await keptLineups();
    await addLineup({ ...CHLOE, rewrites: anna.clientUuid }, 'm1', 20);
    await engine.drain();
    const { tappedAt: _t, clientUuid: _c, outboxId: _o, ...staleAnswer } = annaKept!;

    await keepList('m1', 'lineups', [staleAnswer]);

    expect((await hit()).redStamp).toEqual({ teamSlotId: 'slot-chloe', position: 1 });
  });

  it('an empty seat: the number only', async () => {
    await addLineup({ position: 3, teamSlotId: null, name: null });
    expect((await hit()).redStamp).toEqual({ teamSlotId: null, position: 3 });
  });

  it('no line-up: no stamp, and no key', async () => {
    expect(noStamp(await hit())).toEqual([]);
  });

  // A team with no named member gets no line-up row ("Who starts?" asks nothing for it).
  it('a team with no names: no stamp for its corner', async () => {
    await keepList('m1', 'lineups', [listed()]);
    const row = await hit();
    expect(row.redStamp).toEqual({ teamSlotId: 'slot-anna', position: 1 });
    expect(noStamp(row)).toEqual(['redStamp']);
  });

  it('a bout with no team: no stamp and no key, whatever the tablet keeps for its id', async () => {
    await keepList('m1', 'lineups', [listed()]);
    expect(noStamp(await hit({ red: null, blue: null }))).toEqual([]);
    expect(noStamp(await hit(null))).toEqual([]);
  });
});

describe('a card and a protest take their own side only', () => {
  beforeEach(async () => {
    await keepList('m1', 'lineups', [listed()]);
    await addLineup({ teamId: PARIS, teamName: 'Paris', ...MARC });
  });

  it('a card against Paris names Paris’s Fighter, and no corner', async () => {
    const id = await queueCard({
      matchId: 'm1',
      sequence: 1,
      side: { kind: 'team', id: PARIS },
      bout: BOUT,
      directCard: 'yellow',
      reason: 'Excessive force',
      cardedColor: 'blue',
    });

    const row = (await db.outbox.get(id))!;
    expect(row.stamp).toEqual({ teamSlotId: 'slot-marc', position: 2 });
    expect(noStamp(row)).toEqual(['stamp']);
  });

  it('a protest of Lyon names Lyon’s Fighter', async () => {
    const clientUuid = await queueProtest({
      matchId: 'm1',
      sequence: 1,
      side: { kind: 'team', id: LYON },
      clockTimeMs: null,
      round: 1,
      bout: BOUT,
      cardedColor: 'red',
    });

    const row = (await db.outbox.where('clientUuid').equals(clientUuid).first())!;
    expect(row.stamp).toEqual({ teamSlotId: 'slot-anna', position: 1 });
    expect(noStamp(row)).toEqual(['stamp']);
  });

  it('a card against a Fighter’s Registration: no stamp, and no key', async () => {
    const id = await queueCard({
      matchId: 'm1',
      sequence: 1,
      side: { kind: 'registration', id: 'reg-1' },
      bout: BOUT,
      directCard: 'yellow',
      reason: 'Excessive force',
    });
    expect(noStamp((await db.outbox.get(id))!)).toEqual([]);
  });
});
