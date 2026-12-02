/**
 * What a row of the queue is, apart from a tap: an entry of the bout's sheet
 * (`isSheetEntry`), and a row that holds its bout (`holdsItsBout`). Pinned for
 * every kind of row, so a new kind is a decision and not a fall-through.
 *
 * The sync bar's count of the held rows that hold their bout is the count of
 * the held rows while every kind holds its bout.
 */

import { beforeEach, describe, expect, it } from 'vitest';
import 'fake-indexeddb/auto';
import { db, holdsItsBout, isSheetEntry, isTap, type OutboxKind } from './db';
import { SyncEngine, type SyncState } from './sync';

const KINDS: OutboxKind[] = ['exchange', 'penalty', 'protest', 'press', 'round', 'level'];
const SHEET: OutboxKind[] = ['exchange', 'penalty', 'protest'];

beforeEach(async () => {
  await db.outbox.clear();
  await db.rejected.clear();
});

describe('isSheetEntry', () => {
  it('is a hit, a card or a protest, and no tap', () => {
    for (const kind of KINDS) {
      expect(isSheetEntry({ kind }), kind).toBe(SHEET.includes(kind));
    }
    expect(isSheetEntry({}), 'a row from before the queue knew kinds is a hit').toBe(true);
  });

  it('is, for the kinds of today, every row that is no tap', () => {
    for (const kind of KINDS) expect(isSheetEntry({ kind }), kind).toBe(!isTap({ kind }));
  });
});

describe('holdsItsBout', () => {
  it('is every kind of row of today', () => {
    for (const kind of KINDS) expect(holdsItsBout({ kind }), kind).toBe(true);
    expect(holdsItsBout({}), 'a row from before the queue knew kinds is a hit').toBe(true);
  });
});

/** One held row of each kind given, then the state the engine says. */
async function heldState(kinds: OutboxKind[]): Promise<SyncState | undefined> {
  for (const [at, kind] of kinds.entries()) {
    await db.rejected.add({
      kind,
      clientUuid: `uuid-${at}`,
      matchId: `m${at}`,
      sequence: SHEET.includes(kind) ? 1 : 0,
      occurredAt: new Date().toISOString(),
      createdAt: Date.now(),
      attempts: 0,
      rejectedReason: 'Match is locked',
      rejectedAt: Date.now(),
    });
  }
  const engine = new SyncEngine('http://localhost:4000');
  const states: SyncState[] = [];
  engine.subscribe((state) => states.push(state));
  await engine.refreshState();
  return states.at(-1);
}

describe('SyncState.heldBoutCount', () => {
  it.each(KINDS)('counts a held %s row, as rejectedCount does', async (kind) => {
    expect(await heldState([kind])).toMatchObject({ rejectedCount: 1, heldBoutCount: 1 });
  });

  it('counts every held row of the six kinds', async () => {
    expect(await heldState(KINDS)).toMatchObject({ rejectedCount: 6, heldBoutCount: 6 });
  });

  it('is 0 with nothing held', async () => {
    expect(await heldState([])).toMatchObject({ rejectedCount: 0, heldBoutCount: 0 });
  });
});
