import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { nextTurnOf, onPisteOf } from '@myclash/types/lineups';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db, type OutboxEntry } from './db';
import { forgetBout, keepList, keptList } from './kept-bout';
import {
  lineupUnion,
  mergeLineupRows,
  readLineupUnion,
  voidKeptLineups,
  type KeptLineupRow,
  type QueuedLineup,
} from './kept-lineups';

/**
 * The line-up list the tablet keeps (slice 2b, call 3) and who is on from it and the queue
 * (call 4). Lyon fights Paris; Anna, Ben and Chloé (a Reserve) are Lyon's.
 */
const LYON = 'team-lyon';
const AT = '2026-12-02T10:00:00.000Z';

const row = (over: Partial<KeptLineupRow> = {}): KeptLineupRow => ({
  id: 'lu-1',
  teamId: LYON,
  turn: 1,
  position: 1,
  teamSlotId: 'slot-anna',
  name: 'Anna',
  removed: false,
  occurredAt: AT,
  recordedAt: AT,
  voided: false,
  ...over,
});

const LOCALS = { tappedAt: 1_000, clientUuid: 'tap-1', outboxId: 7 };

/** A queued change of fighter, as the queue will hold it (T3 writes the row: kind `lineup`). */
const queued = (over: Partial<QueuedLineup> = {}, lineup: Partial<QueuedLineup['lineup']> = {}) =>
  ({
    id: 10,
    createdAt: 2_000,
    occurredAt: AT,
    ...over,
    lineup: {
      teamId: LYON,
      turn: 1,
      position: 2,
      teamSlotId: 'slot-ben',
      name: 'Ben',
      ...lineup,
    },
  }) as QueuedLineup;

beforeEach(async () => {
  await db.reads.clear();
  await db.outbox.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('mergeLineupRows', () => {
  it('keeps a row a later answer no longer lists', () => {
    const turn2 = row({ id: 'lu-2', turn: 2 });
    expect(mergeLineupRows([row(), turn2], [row()])).toEqual([row(), turn2]);
  });

  it('adds the rows it did not hold', () => {
    const turn2 = row({ id: 'lu-2', turn: 2 });
    expect(mergeLineupRows([row()], [turn2])).toEqual([row(), turn2]);
  });

  // A list read asked before the POST lands after its answer: same id, the old version, Anna.
  it('keeps the answer of a send over a stale read that lands after it', () => {
    const answer = row({ position: 3, teamSlotId: 'slot-chloe', name: 'Chloé' });
    const kept = mergeLineupRows([], [{ ...answer, recordedAt: '2026-12-02T10:00:00.004Z' }]);

    const merged = mergeLineupRows(kept, [row()]);

    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({ name: 'Chloé', teamSlotId: 'slot-chloe', position: 3 });
  });

  it('takes the copy of a later version', () => {
    const later = row({ name: 'Ben', teamSlotId: 'slot-ben', recordedAt: '2026-12-02T10:00:01Z' });
    expect(mergeLineupRows([row()], [later])[0]).toMatchObject({ name: 'Ben' });
  });

  it('leaves a voided row voided when a stale copy that is not voided lands after', () => {
    const voided = row({ voided: true, recordedAt: '2026-12-02T10:05:00.000Z' });
    expect(mergeLineupRows([voided], [row()])[0]?.voided).toBe(true);
    // A later copy that is not voided cannot bring the turn back either.
    const later = row({ recordedAt: '2026-12-02T10:06:00.000Z' });
    expect(mergeLineupRows([voided], [later])[0]?.voided).toBe(true);
  });

  it('voids the kept row when a later copy says voided', () => {
    const voided = row({ voided: true, recordedAt: '2026-12-02T10:05:00.000Z' });
    expect(mergeLineupRows([row()], [voided])[0]?.voided).toBe(true);
  });

  // The same instant written two ways: as text the answer would win.
  it('keeps the kept copy on a tie of the versions, compared as times', () => {
    const tie = row({ name: 'Ben', teamSlotId: 'slot-ben', recordedAt: '2026-12-02T10:00:00Z' });
    expect(mergeLineupRows([row()], [tie])[0]).toMatchObject({ name: 'Anna' });
  });

  // 1 ms later, though its text sorts first.
  it('takes a copy one millisecond later, compared as times', () => {
    const later = row({
      name: 'Ben',
      teamSlotId: 'slot-ben',
      recordedAt: '2026-12-02T09:00:00.001-01:00',
    });
    expect(mergeLineupRows([row()], [later])[0]).toMatchObject({ name: 'Ben' });
  });

  it('keeps the local fields while the winning copy names the same pick', () => {
    const later = row({ recordedAt: '2026-12-02T10:00:01.000Z', removed: true });
    expect(mergeLineupRows([row(LOCALS)], [later])[0]).toEqual({ ...later, ...LOCALS });
  });

  it('drops all three local fields when the winning copy names another pick', () => {
    const other = row({ name: 'Ben', teamSlotId: 'slot-ben', recordedAt: '2026-12-02T10:00:01Z' });
    const merged = mergeLineupRows([row(LOCALS)], [other])[0]!;
    expect(merged).toEqual(other);
    expect(merged).not.toHaveProperty('tappedAt');
    expect(merged).not.toHaveProperty('clientUuid');
    expect(merged).not.toHaveProperty('outboxId');
  });

  // The same seat number with no row: another pick (a member deleted since).
  it('takes a number with no row for another pick', () => {
    const emptied = row({ teamSlotId: null, name: null, recordedAt: '2026-12-02T10:00:01Z' });
    expect(mergeLineupRows([row(LOCALS)], [emptied])[0]).not.toHaveProperty('tappedAt');
  });
});

describe('the kept line-up list', () => {
  it('merges each read into what it holds, and never drops a row', async () => {
    const answer = row({
      name: 'Chloé',
      teamSlotId: 'slot-chloe',
      recordedAt: '2026-12-02T10:00:00.009Z',
    });
    await keepList('bout-1', 'lineups', [answer, row({ id: 'lu-2', turn: 2 })]);

    await keepList('bout-1', 'lineups', [row()]);

    const kept = await keptList<KeptLineupRow>('bout-1', 'lineups');
    expect(kept?.map((r) => [r.id, r.name])).toEqual([
      ['lu-1', 'Chloé'],
      ['lu-2', 'Anna'],
    ]);
  });

  it('merges in one write transaction over the kept reads', async () => {
    const spy = vi.spyOn(db, 'transaction');
    await keepList('bout-1', 'lineups', [row()]);
    expect(spy.mock.calls[0]?.slice(0, 2)).toEqual(['rw', db.reads]);
  });

  it('is forgotten with its bout', async () => {
    await keepList('bout-1', 'lineups', [row()]);
    await keepList('bout-2', 'lineups', [row()]);

    await forgetBout('bout-1');

    expect(await keptList('bout-1', 'lineups')).toBeNull();
    expect(await keptList('bout-2', 'lineups')).not.toBeNull();
  });

  it('is voided whole by the pad’s own Reset, and stays voided after a stale read', async () => {
    await keepList('bout-1', 'lineups', [row(), row({ id: 'lu-2', teamId: 'team-paris' })]);
    await keepList('bout-2', 'lineups', [row()]);

    await voidKeptLineups('bout-1');
    await keepList('bout-1', 'lineups', [row()]);

    const kept = await keptList<KeptLineupRow>('bout-1', 'lineups');
    expect(kept?.map((r) => r.voided)).toEqual([true, true]);
    expect((await keptList<KeptLineupRow>('bout-2', 'lineups'))?.[0]?.voided).toBe(false);
  });

  it('voids nothing on a bout it holds no list of', async () => {
    await voidKeptLineups('bout-1');
    expect(await keptList('bout-1', 'lineups')).toBeNull();
  });
});

describe('lineupUnion (who is on, from the kept list and the queue)', () => {
  it('lets a queued row beat the kept row of its turn', () => {
    const union = lineupUnion([row()], [queued()]);
    expect(onPisteOf(union, LYON)).toMatchObject({ name: 'Ben', position: 2 });
    expect(union).toHaveLength(1);
  });

  it('lets a later queued row beat an earlier one of its turn', () => {
    const chloe = queued({ id: 11 }, { name: 'Chloé', teamSlotId: 'slot-chloe', position: 3 });
    expect(onPisteOf(lineupUnion([], [chloe, queued()]), LYON)).toMatchObject({ name: 'Chloé' });
  });

  // Anna's held row is put back by a Retry, at its old outbox id, after Ben was picked and sent.
  it('lets a kept row tapped later on this tablet beat a queued row of its turn', () => {
    const ben = row({
      name: 'Ben',
      teamSlotId: 'slot-ben',
      position: 2,
      ...{ tappedAt: 5_000, clientUuid: 'tap-ben', outboxId: 12 },
    });
    const anna = queued(
      { id: 10, createdAt: 2_000 },
      { name: 'Anna', teamSlotId: 'slot-anna', position: 1 },
    );
    expect(onPisteOf(lineupUnion([ben], [anna]), LYON)).toMatchObject({ name: 'Ben' });
  });

  it('lets a queued row beat a kept row tapped before it, or tapped on another tablet', () => {
    const earlier = row(LOCALS);
    expect(onPisteOf(lineupUnion([earlier], [queued()]), LYON)).toMatchObject({ name: 'Ben' });
    expect(onPisteOf(lineupUnion([row()], [queued()]), LYON)).toMatchObject({ name: 'Ben' });
  });

  // Closing B Minor 2: the tablet's clock is corrected backwards between Ben (kept, tapped 10:09
  // on a clock 10 minutes fast) and Chloé (queued, 10:01). The queue order decides, not the clock.
  it('lets a queued row later in the queue beat a kept row whose tap reads later on the clock', () => {
    const ben = row({
      name: 'Ben',
      teamSlotId: 'slot-ben',
      position: 2,
      ...{ tappedAt: 9 * 60_000, clientUuid: 'tap-ben', outboxId: 5 },
    });
    const chloe = queued(
      { id: 6, createdAt: 60_000 },
      { name: 'Chloé', teamSlotId: 'slot-chloe', position: 2 },
    );
    expect(onPisteOf(lineupUnion([ben], [chloe]), LYON)).toMatchObject({ name: 'Chloé' });
  });

  it('leaves out the voided kept rows, so a reset starts again at turn 1', () => {
    const union = lineupUnion(
      [row({ voided: true }), row({ id: 'lu-2', turn: 2, voided: true })],
      [],
    );
    expect(onPisteOf(union, LYON)).toBeNull();
    expect(nextTurnOf(union, LYON)).toBe(1);
  });

  it('counts a queued row in the next turn', () => {
    const union = lineupUnion([row()], [queued({}, { turn: 2 })]);
    expect(nextTurnOf(union, LYON)).toBe(3);
    expect(onPisteOf(union, LYON)).toMatchObject({ name: 'Ben' });
  });
});

/** Writes a queued change of fighter straight into the outbox (the queue's writer is T3's). */
async function queue(matchId: string, entry: QueuedLineup): Promise<number> {
  const stored = {
    kind: 'lineup',
    matchId,
    sequence: 0,
    attempts: 0,
    ...entry,
    clientUuid: `uuid-${entry.id}`,
  };
  return db.outbox.add(stored as unknown as OutboxEntry);
}

describe('readLineupUnion', () => {
  it('reads the kept list and the bout’s queued changes of fighter, and nothing else', async () => {
    await keepList('bout-1', 'lineups', [row()]);
    await queue('bout-1', queued());
    await queue('bout-2', queued({ id: 12 }, { name: 'Zed' }));
    await db.outbox.add({
      clientUuid: 'hit-1',
      matchId: 'bout-1',
      sequence: 1,
      occurredAt: AT,
      createdAt: 3_000,
      attempts: 0,
    });

    const union = await readLineupUnion('bout-1');

    expect(union).toHaveLength(1);
    expect(onPisteOf(union, LYON)).toMatchObject({ name: 'Ben', teamSlotId: 'slot-ben' });
  });

  it('reads both halves in one read transaction over the kept reads and the queue', async () => {
    const spy = vi.spyOn(db, 'transaction');
    await readLineupUnion('bout-1');
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0]?.slice(0, 3)).toEqual(['r', db.reads, db.outbox]);
  });

  // Chloé's send is answered while the screen reads: the answer is merged into the kept list and
  // the queued row deleted, in one transaction (T3's `fileLineupSent`). The screen sees one or
  // the other, never neither.
  it('sees a send filed during the read either queued or kept, never neither', async () => {
    await keepList('bout-1', 'lineups', [row()]);
    const chloe = queued({}, { turn: 2, name: 'Chloé', teamSlotId: 'slot-chloe', position: 3 });
    const outboxId = await queue('bout-1', chloe);
    const answer = row({
      id: 'lu-2',
      turn: 2,
      name: 'Chloé',
      teamSlotId: 'slot-chloe',
      position: 3,
    });
    const fileSent = () =>
      db.transaction('rw', db.reads, db.outbox, async () => {
        await keepList('bout-1', 'lineups', [answer]);
        await db.outbox.delete(outboxId);
      });

    // The send is filed the moment the kept half has been read.
    let filed: Promise<void> | undefined;
    const get = db.reads.get.bind(db.reads);
    vi.spyOn(db.reads, 'get').mockImplementation(((key: string) => {
      const read = get(key);
      if (key === 'lineups/bout-1' && !filed) {
        void read.then(() => {
          filed = Dexie.ignoreTransaction(fileSent);
        });
      }
      return read;
    }) as typeof db.reads.get);

    const union = await readLineupUnion('bout-1');
    await vi.waitFor(() => expect(filed).toBeDefined());
    await filed;

    expect(onPisteOf(union, LYON)).toMatchObject({ name: 'Chloé' });
    expect(await db.outbox.count()).toBe(0);
  });
});
