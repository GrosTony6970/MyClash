/**
 * A change of fighter on the tablet (slice 2b, call 2): the row the queue keeps, the body the
 * line-up door receives, and how the server's answer is kept.
 */
import 'fake-indexeddb/auto';
import type { LineupRow } from '@myclash/types/lineups';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from './db';
import { keepSentLineup } from './lineup-queue';
import { lineupBody } from './lineup-send';
import { ANNA, BEN, LYON, addLineup, clearAll, keptLineups } from './sync.lineup.fixtures';
import { AT_TEN, BOUT } from './sync.press.fixtures';

beforeEach(clearAll);

/** The server's row for Lyon's turn 1 of bout m1. */
const answer = (over: Partial<LineupRow> = {}): LineupRow => ({
  id: 'lu-1',
  teamId: LYON,
  turn: 1,
  position: 1,
  teamSlotId: 'slot-anna',
  name: 'Anna',
  removed: false,
  occurredAt: '2026-10-10T10:00:00.000Z',
  recordedAt: '2026-10-10T10:00:01.000Z',
  voided: false,
  ...over,
});

describe('queueLineup', () => {
  it('writes a row of kind lineup with sequence 0, the tap’s clocks and the bout’s names', async () => {
    const row = await addLineup({}, 'm1', 30);

    expect(await db.outbox.get(row.id!)).toEqual({
      id: row.id,
      kind: 'lineup',
      clientUuid: row.clientUuid,
      matchId: 'm1',
      sequence: 0,
      occurredAt: '2026-10-10T10:00:30.000Z',
      lineup: { teamId: LYON, teamName: 'Lyon', turn: 1, ...ANNA, rewrites: null },
      pressedPerf: AT_TEN.page + 30_000,
      pressOrigin: AT_TEN.origin,
      bout: BOUT,
      createdAt: AT_TEN.wall + 30_000,
      attempts: 0,
    });
  });

  it('keeps the change it rewrites when the caller names one', async () => {
    const row = await addLineup({ ...BEN, rewrites: 'tap-of-anna' });
    expect(row.lineup?.rewrites).toBe('tap-of-anna');
  });
});

describe('the body of the line-up door', () => {
  it('names the tap, the team, the turn and the pick, with its two times; never a name', async () => {
    const row = await addLineup({}, 'm1', 0);
    const now = { ...AT_TEN, wall: AT_TEN.wall + 5_000, page: AT_TEN.page + 5_000 };

    expect(lineupBody(row, now)).toEqual({
      clientUuid: row.clientUuid,
      teamId: LYON,
      turn: 1,
      position: 1,
      teamSlotId: 'slot-anna',
      occurredAt: '2026-10-10T10:00:00.000Z',
      sentAt: '2026-10-10T10:00:05.000Z',
      rewrites: null,
      duel: null,
    });
  });

  it('names the duel of a pick in a series of duels', async () => {
    const row = await addLineup({ ...BEN, duel: 2 }, 'm1', 0);

    expect(lineupBody(row, AT_TEN)).toEqual({
      clientUuid: row.clientUuid,
      teamId: LYON,
      turn: 1,
      position: 1,
      teamSlotId: 'slot-ben',
      occurredAt: '2026-10-10T10:00:00.000Z',
      sentAt: '2026-10-10T10:00:00.000Z',
      rewrites: null,
      duel: 2,
    });
  });

  it('sends an empty seat as a null row, and a correction by its tap', async () => {
    const row = await addLineup({ position: 3, teamSlotId: null, name: null, rewrites: 'tap-1' });
    expect(lineupBody(row, AT_TEN)).toMatchObject({
      position: 3,
      teamSlotId: null,
      rewrites: 'tap-1',
    });
  });
});

describe('the server took it (keepSentLineup)', () => {
  it('merges the answer and drops the row in ONE write transaction over reads and outbox', async () => {
    const row = await addLineup();
    const transaction = vi.spyOn(db, 'transaction');

    await keepSentLineup(row, answer());

    // The first is the outer one; the merge's own (`keepLineups`) runs inside it.
    expect(transaction.mock.calls[0]!.slice(0, 3)).toEqual(['rw', db.reads, db.outbox]);
    expect(await db.outbox.count()).toBe(0);
    expect(await db.synced.count(), 'synced holds the sheet’s entries only').toBe(0);
    expect(await keptLineups()).toHaveLength(1);
  });

  it('keeps nothing when the row cannot leave the queue: the two land together or not at all', async () => {
    const row = await addLineup();
    vi.spyOn(db.outbox, 'delete').mockImplementation(() => {
      throw new Error('the store is full');
    });

    await expect(keepSentLineup(row, answer())).rejects.toThrow('the store is full');

    expect(await keptLineups()).toEqual([]);
    expect(await db.outbox.count()).toBe(1);
  });

  it('keeps the tap’s local fields when the answer names this row’s own pick', async () => {
    const row = await addLineup({}, 'm1', 12);

    await keepSentLineup(row, answer());

    expect(await keptLineups()).toEqual([
      {
        ...answer(),
        tappedAt: AT_TEN.wall + 12_000,
        clientUuid: row.clientUuid,
        outboxId: row.id,
      },
    ]);
  });

  it('keeps none of them when the answer names another pick (another tablet’s later tap)', async () => {
    const row = await addLineup();

    await keepSentLineup(row, answer({ ...BEN }));

    const [kept] = await keptLineups();
    expect(kept).toEqual(answer({ ...BEN }));
  });

  // A member deleted since: the server keeps the number with no row (ruling 1277's gap).
  it('keeps none of them when the answer keeps the number with no row', async () => {
    const row = await addLineup();

    await keepSentLineup(row, answer({ teamSlotId: null, name: null }));

    const [kept] = await keptLineups();
    expect(kept).not.toHaveProperty('tappedAt');
    expect(kept).not.toHaveProperty('clientUuid');
    expect(kept).not.toHaveProperty('outboxId');
  });

  it('keeps none of them for the same member at another number', async () => {
    const row = await addLineup();
    await keepSentLineup(row, answer({ position: 2 }));
    expect((await keptLineups())[0]).not.toHaveProperty('tappedAt');
  });

  // The API sends `duel: null` on a relay row; a relay pick holds no `duel` key (ruling 1187).
  it('keeps them for a relay pick the server answers with a null duel', async () => {
    const row = await addLineup({}, 'm1', 12);

    await keepSentLineup(row, answer({ duel: null }));

    expect((await keptLineups())[0]).toMatchObject({
      tappedAt: AT_TEN.wall + 12_000,
      clientUuid: row.clientUuid,
      outboxId: row.id,
    });
  });

  it('keeps none of them when the answer names the same pick for another duel', async () => {
    const row = await addLineup({ duel: 2 });
    await keepSentLineup(row, answer({ duel: 3 }));
    expect((await keptLineups())[0]).not.toHaveProperty('tappedAt');
  });
});
