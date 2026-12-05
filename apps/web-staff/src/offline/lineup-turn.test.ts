/**
 * Rewrite or new turn (slice 2b, call 5; rulings 1187, 1190, 1226): the turn a change of fighter
 * takes is decided by the queue, inside the transaction that writes it. A re-pick before the clock
 * runs and before any entry is ONE change (the same turn, naming the tap it corrects); anything
 * since makes a new one. All of it on the tablet, with no network.
 */
import 'fake-indexeddb/auto';
import type { LineupRow } from '@myclash/types/lineups';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClockState } from '../components/scoreboard-clock';
import { queueCard } from './card-queue';
import { db, type OutboxEntry } from './db';
import { keepClock, keepList } from './kept-bout';
import { keepSentLineup, queueLineup } from './lineup-queue';
import { rewritesChange } from './lineup-turn';
import { enqueue, markSynced, quarantine } from './outbox';
import { queueProtest } from './protest-queue';
import { ANNA, BEN, CHLOE, LYON, PARIS, clearAll } from './sync.lineup.fixtures';
import { SyncEngine } from './sync';
import { API_URL, AT_TEN, BOUT, addPress, addRound, mockServer } from './sync.press.fixtures';

beforeEach(clearAll);
afterEach(() => vi.restoreAllMocks());

/** Who is picked: a seat's own number, or null for a Reserve (the queue decides hers). */
type Who = Omit<typeof ANNA, 'position'> & { position: number | null };
const DAN = { position: 2, teamSlotId: 'slot-dan', name: 'Dan' };

/** The official picks `who` for Lyon, `seconds` after 10:00 on the tablet's clock. */
function change(who: Who, seconds: number): Promise<OutboxEntry | null> {
  const ms = seconds * 1000;
  return queueLineup(
    {
      matchId: 'm1',
      bout: BOUT,
      teamIds: [LYON, PARIS],
      pick: { teamId: LYON, teamName: 'Lyon', ...who },
    },
    { wall: AT_TEN.wall + ms, page: AT_TEN.page + ms, origin: AT_TEN.origin },
  );
}

/** Lyon's turn 1 from a list read: Anna, tapped on no tablet this one knows. */
const annaFromRead = () =>
  keepList('m1', 'lineups', [
    {
      id: 'lu-1',
      teamId: LYON,
      turn: 1,
      ...ANNA,
      removed: false,
      occurredAt: '2026-10-10T09:59:00.000Z',
      recordedAt: '2026-10-10T09:59:00.000Z',
      voided: false,
    } satisfies LineupRow,
  ]);

const sentAs = (row: OutboxEntry, over: Partial<LineupRow> = {}): LineupRow => ({
  id: `lu-${row.lineup!.turn}`,
  teamId: LYON,
  turn: row.lineup!.turn,
  position: row.lineup!.position,
  teamSlotId: row.lineup!.teamSlotId,
  name: row.lineup!.name,
  removed: false,
  occurredAt: row.occurredAt,
  recordedAt: row.occurredAt,
  voided: false,
  ...over,
});

const clock = (activeMs: number): ClockState => ({
  matchId: 'm1',
  status: 'halted',
  activeMs,
  runningFrom: null,
  totalActiveMs: activeMs,
  startedAt: '2026-10-10T10:00:01.000Z',
});

/** A hit of the bout tapped `seconds` after 10:00. */
const hitAt = (seconds: number) =>
  enqueue({
    clientUuid: crypto.randomUUID(),
    matchId: 'm1',
    sequence: 1,
    type: 'clean',
    occurredAt: new Date(AT_TEN.wall + seconds * 1000).toISOString(),
    firstStrikerColor: 'red',
    firstStrikeValue: 2,
    bout: BOUT,
  });

/**
 * Runs `enter` with the tablet's clock at `seconds` after 10:00: the card, the protest and the
 * sent mark read the clock themselves. Only `Date` is faked; the store's timers stay real.
 */
async function atSecond<T>(seconds: number, enter: () => Promise<T>): Promise<T> {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(AT_TEN.wall + seconds * 1000);
  try {
    return await enter();
  } finally {
    vi.useRealTimers();
  }
}

/** A yellow card for Lyon, tapped `seconds` after 10:00. */
const card = (seconds: number) =>
  atSecond(seconds, () =>
    queueCard({
      matchId: 'm1',
      sequence: 2,
      side: { kind: 'team', id: LYON },
      bout: BOUT,
      directCard: 'yellow',
      reason: 'Excessive force',
      cardedColor: 'red',
    }),
  );

describe('rewritesChange', () => {
  const ben = { tappedAt: 1_000, clientUuid: 'uuid-ben', outboxId: 5 };

  it('rewrites a change tapped here, with no run and no entry since', () => {
    expect(rewritesChange(ben, [], undefined)).toBe(true);
    expect(rewritesChange(ben, [999], 4)).toBe(true);
  });

  it('a change of another tablet or of a read, a run since, or an entry since: a new turn', () => {
    expect(rewritesChange(null, [], undefined)).toBe(false);
    expect(rewritesChange(ben, [], 6)).toBe(false);
    expect(rewritesChange(ben, [1_000], undefined)).toBe(false);
  });
});

describe('a re-pick at the same halt (ruling 1187)', () => {
  it('is decided in ONE rw transaction over outbox, reads, rejected and synced', async () => {
    const transaction = vi.spyOn(db, 'transaction');

    await change(BEN, 1);

    expect(transaction).toHaveBeenCalledTimes(1);
    const [mode, tables] = transaction.mock.calls[0]!;
    expect(mode).toBe('rw');
    expect(tables).toEqual([db.outbox, db.reads, db.rejected, db.synced]);
  });

  it('Ben (queued), then Chloé with no entry since: the same turn, naming Ben’s tap', async () => {
    await annaFromRead();
    const ben = await change(BEN, 1);
    const chloe = await change(CHLOE, 2);

    expect(ben?.lineup).toMatchObject({ turn: 2, rewrites: null });
    expect(chloe?.lineup).toMatchObject({ turn: 2, rewrites: ben!.clientUuid });
  });

  it('Ben sent and kept, then Chloé: the same turn, naming Ben’s tap from the kept row', async () => {
    await annaFromRead();
    const ben = (await change(BEN, 1))!;
    await keepSentLineup(ben, sentAs(ben));
    expect(await db.outbox.count(), 'Ben left the queue').toBe(0);

    const chloe = await change(CHLOE, 2);

    expect(chloe?.lineup).toMatchObject({ turn: 2, rewrites: ben.clientUuid });
  });

  it('Ben’s row answered with another tablet’s pick of the turn: Chloé is a new turn', async () => {
    await annaFromRead();
    const ben = (await change(BEN, 1))!;
    await keepSentLineup(ben, sentAs(ben, DAN));

    expect((await change(CHLOE, 2))?.lineup).toMatchObject({ turn: 3, rewrites: null });
  });

  it('a change from a read is a new turn; the first change of a bout is turn 1 (ruling 1188)', async () => {
    expect((await change(BEN, 1))?.lineup).toMatchObject({ turn: 1, rewrites: null });
    await db.outbox.clear();
    await annaFromRead();
    expect((await change(CHLOE, 2))?.lineup).toMatchObject({ turn: 2, rewrites: null });
  });

  it('picking who is on writes nothing', async () => {
    await annaFromRead();

    expect(await change(ANNA, 1)).toBeNull();
    expect(await db.outbox.count()).toBe(0);
  });
});

describe('the clock ran since the change (ruling 1226)', () => {
  it('"Who starts?" Anna, Start, 30 s with no entry, Halt, Ben: turn 2', async () => {
    await change(ANNA, 0);
    await addPress('start', 'm1', 1);
    await addPress('halt', 'm1', 31);

    expect((await change(BEN, 32))?.lineup).toMatchObject({ turn: 2, rewrites: null });
  });

  it('Ben at one halt, Resume, Halt again, Chloé with no entry since: a new turn', async () => {
    await annaFromRead();
    await change(BEN, 1);
    await addPress('resume', 'm1', 2);
    await addPress('halt', 'm1', 20);

    expect((await change(CHLOE, 21))?.lineup).toMatchObject({ turn: 3, rewrites: null });
  });

  it('the same halt read twice: the Halt answered with the server’s clock leaves one change', async () => {
    await annaFromRead();
    await addPress('start', 'm1', 0);
    await keepClock('m1', clock(30_000));
    const halt = await addPress('halt', 'm1', 30);
    const ben = await change(BEN, 31);
    // The Halt is sent and answered: it leaves the queue; the server's reading is kept.
    await db.outbox.delete(halt.id!);
    await keepClock('m1', clock(30_400));

    expect((await change(CHLOE, 32))?.lineup).toMatchObject({
      turn: 2,
      rewrites: ben!.clientUuid,
    });
  });

  it('a clock reset to 0 after the run does not undo it: Ben is turn 2', async () => {
    await change(ANNA, 0);
    await addPress('start', 'm1', 1);
    await addPress('halt', 'm1', 31);
    await keepClock('m1', clock(0));

    expect((await change(BEN, 40))?.lineup).toMatchObject({ turn: 2, rewrites: null });
  });

  it('a tablet clock corrected backwards before the Start: queue order decides, Ben is turn 2', async () => {
    await change(ANNA, 30);
    // The Start's wall time is earlier than Anna's tap; its place in the queue is later.
    await addPress('start', 'm1', 0);
    await addPress('halt', 'm1', 5);

    expect((await change(BEN, 10))?.lineup).toMatchObject({ turn: 2, rewrites: null });
  });

  describe('a best-of-3 relay', () => {
    // Round 1: "Who starts?" Anna, Start, fought with no entry, End round.
    beforeEach(async () => {
      await change(ANNA, 0);
      await addPress('start', 'm1', 1);
      await addRound('end', 1, 'm1', 90);
    });

    it('round 1 fought with no entry, another Fighter at "Start round 2": a new turn', async () => {
      expect((await change(BEN, 100))?.lineup).toMatchObject({ turn: 2, rewrites: null });
    });

    it('round 2’s "Who starts?" and a change at its 0-halt before any Resume: one change', async () => {
      const ben = await change(BEN, 100);
      await addRound('advance', 2, 'm1', 101);

      expect((await change(CHLOE, 102))?.lineup).toMatchObject({
        turn: 2,
        rewrites: ben!.clientUuid,
      });
    });
  });
});

describe('a sheet entry since the change (ruling 1190): the next pick is a new turn', () => {
  // Ben is picked at 10:00:01; each entry is tapped at 10:00:05.
  it.each([
    ['a hit', () => hitAt(5)],
    ['a card', () => card(5)],
    [
      'a protest',
      () =>
        atSecond(5, () =>
          queueProtest({
            matchId: 'm1',
            sequence: 3,
            side: { kind: 'team', id: LYON },
            clockTimeMs: null,
            round: 1,
            bout: BOUT,
            cardedColor: 'red',
          }),
        ),
    ],
    [
      'a held card (refused, in the inbox)',
      async () => {
        await card(5);
        const row = await db.outbox.filter((one) => one.kind === 'penalty').first();
        await quarantine(row!.id!, 'refused', 'bout_locked');
        expect(await db.rejected.count()).toBe(1);
      },
    ],
    [
      'a hit sent, before any list read brought it',
      async () => {
        const id = await hitAt(5);
        const row = (await db.outbox.get(id))!;
        await atSecond(5, () => markSynced(id, row.clientUuid, 'm1', 1, 'server-hit'));
      },
    ],
    // The plan's `≥`: an entry at the very millisecond of the tap counts.
    ['a hit at the same millisecond as the change', () => hitAt(1)],
  ])('%s', async (_, enter) => {
    await annaFromRead();
    await change(BEN, 1);
    await enter();

    expect((await change(CHLOE, 10))?.lineup).toMatchObject({ turn: 3, rewrites: null });
  });

  it('an entry tapped before the change does not count', async () => {
    await annaFromRead();
    await hitAt(0);
    const ben = await change(BEN, 1);

    expect((await change(CHLOE, 10))?.lineup).toMatchObject({ rewrites: ben!.clientUuid });
  });

  // Closing B Minor 1: the time of a sent entry is its tap, not its send. Offline, a hit waits;
  // Chloé (Reserve) is picked by mistake; the network comes back and the hit is sent after her tap;
  // the correction to Dan is still the same change (else ruling 1282 keeps her number).
  it('an entry tapped before the change and sent after it does not count', async () => {
    await annaFromRead();
    await hitAt(0);
    const chloe = (await change({ ...CHLOE, position: null }, 1))!;
    expect(chloe.lineup).toMatchObject({ turn: 2, position: 1 });
    mockServer();
    await new SyncEngine(API_URL).drain();
    expect(await db.outbox.count(), 'the hit and Chloé are sent').toBe(0);
    expect(await db.synced.count()).toBe(1);

    expect((await change(DAN, 10))?.lineup).toMatchObject({
      turn: 2,
      rewrites: chloe.clientUuid,
    });
  });
});
