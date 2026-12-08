/**
 * A change of fighter in a series of duels (slice 6b, B2a; D3, D10; rulings 1187, 1243, 1282;
 * correction 4, Call 29): a pick for duel N is a turn with `duel = N`. "Who is on already" reads
 * that duel's pair only, a pick rewrites only a change of its own duel, and a Reserve goes on as
 * the duel's number in a regular duel. All of it on the tablet, with no network.
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db, type OutboxEntry } from './db';
import { queueLineup } from './lineup-queue';
import { LYON, PARIS, clearAll } from './sync.lineup.fixtures';
import { AT_TEN, BOUT } from './sync.press.fixtures';

beforeEach(clearAll);
afterEach(() => vi.restoreAllMocks());

/** Lyon: Anna 1, Ben 2, Chloé 3; David and Eve are Reserves (the queue decides their number). */
const ANNA = { position: 1, teamSlotId: 'slot-anna', name: 'Anna' };
const BEN = { position: 2, teamSlotId: 'slot-ben', name: 'Ben' };
const CHLOE = { position: 3, teamSlotId: 'slot-chloe', name: 'Chloé' };
const DAVID = { position: null, teamSlotId: 'slot-david', name: 'David' };
const EVE = { position: null, teamSlotId: 'slot-eve', name: 'Eve' };

/** Four regular duels; duel 5 is the extra one. */
const ROUNDS = 4;

/** The official picks `who` for Lyon's duel `duel`, `seconds` after 10:00 on the tablet's clock. */
function pickFor(
  who: { position: number | null; teamSlotId: string; name: string },
  duel: number,
  seconds: number,
): Promise<OutboxEntry | null> {
  const ms = seconds * 1000;
  return queueLineup(
    {
      matchId: 'm1',
      bout: BOUT,
      teamIds: [LYON, PARIS],
      pick: { teamId: LYON, teamName: 'Lyon', ...who, duel, rounds: ROUNDS },
    },
    { wall: AT_TEN.wall + ms, page: AT_TEN.page + ms, origin: AT_TEN.origin },
  );
}

describe('a pick for duel N writes a turn of duel N', () => {
  it('Ben on since duel 1, picked for duel 2: a row of duel 2 (not "who is on already")', async () => {
    await pickFor(BEN, 1, 0);

    const row = await pickFor(BEN, 2, 30);

    expect(row?.lineup).toEqual({
      teamId: LYON,
      teamName: 'Lyon',
      ...BEN,
      duel: 2,
      turn: 2,
      rewrites: null,
    });
    expect(await db.outbox.count()).toBe(2);
  });

  it('the same Fighter picked again for the same duel writes nothing', async () => {
    await pickFor(BEN, 2, 0);
    expect(await pickFor(BEN, 2, 10)).toBeNull();
  });

  it('David for duel 4 after Chloé for duel 3, nothing since: a NEW turn, Chloé’s row stays', async () => {
    const chloe = await pickFor(CHLOE, 3, 0);

    const david = await pickFor(DAVID, 4, 10);

    // Duel 4 of 4 is a regular duel (`duel <= rounds`): the duel's number 4, not Chloé's 3.
    expect(david?.lineup).toMatchObject({ turn: 2, duel: 4, position: 4, rewrites: null });
    expect((await db.outbox.get(chloe!.id!))?.lineup).toMatchObject({ turn: 1, duel: 3 });
  });

  it('Ben then Chloé for duel 2 before the clock runs: one turn, Chloé rewrites Ben (1187)', async () => {
    const ben = await pickFor(BEN, 2, 0);

    const chloe = await pickFor(CHLOE, 2, 10);

    expect(chloe?.lineup).toMatchObject({
      turn: 1,
      duel: 2,
      position: 3,
      rewrites: ben!.clientUuid,
    });
  });
});

describe('a Reserve’s number in a duel (Call 29)', () => {
  it('David for duel 3 while Ben (2) is on: the duel’s number 3, not the leaving Fighter’s', async () => {
    await pickFor(BEN, 2, 0);

    const david = await pickFor(DAVID, 3, 10);

    expect(david?.lineup).toMatchObject({ duel: 3, position: 3 });
  });

  it('David in the extra duel after fighting duel 3 as 3: keeps 3 (ruling 1282)', async () => {
    await pickFor(DAVID, 3, 0);
    await pickFor(ANNA, 4, 10);

    const david = await pickFor(DAVID, 5, 20);

    expect(david?.lineup).toMatchObject({ duel: 5, position: 3 });
  });

  it('a Reserve with no number in the extra duel while Anna (1) is on: 1, never 5', async () => {
    await pickFor(ANNA, 4, 0);

    const eve = await pickFor(EVE, 5, 10);

    expect(eve?.lineup).toMatchObject({ duel: 5, position: 1 });
  });
});
