/**
 * The referee duties that go with the Pools and bouts of a pool round (`round-checks.ts`,
 * `dutiesGone`; slice S7). Marie prepares round 2 again in fewer Pools: Pool 8 goes with its crew, and
 * a Pool that shrinks loses bouts that had a referee and no time yet, which no other line says.
 */
import { describe, expect, it, vi } from 'vitest';
import { filtersFor, queriedTables, selectsFor } from '../../../common/testing/supabase-chain';
import type { DrawRoundDto } from './pool-rounds.dto';
import {
  type CheckWorld,
  T,
  checkDb,
  drawDb,
  entrantIds,
  type PoolSeed,
} from './round-checks.fixtures';

vi.mock('../../notifications/event-handlers/pool-round-notice', () => ({
  seatWordsOf: vi.fn(async () => new Map()),
  tellRoundDrawnLater: vi.fn(),
}));

const ACTIVE = ['assigned', 'confirmed', 'pending'];
const pools = (count: number, size: number): PoolSeed[] =>
  Array.from({ length: count }, (_, i) => ({ number: 5 + i, size }));
/** 24 go on, into round 2 prepared as four Pools of 6, Pools 5 to 8. */
const FOUR: CheckWorld = {
  entrants: 40,
  cuts: [{ goOn: 24, by: 'overall' }],
  round2: { pools: pools(4, 6) },
};
const prepareIn = async (w: CheckWorld, poolCount: number) => {
  const { db, prepare } = checkDb(w);
  return { db, check: await prepare.checkPrepare(T, 2, { poolCount }) };
};

describe('the duties that go with a round prepared again', () => {
  it('counts those of the Pool that goes, on it and on its bouts, and of no other', async () => {
    const duties = [
      { pool_id: 'pool-8' },
      { match_id: 'p8-b1' },
      { match_id: 'p8-b15' },
      { pool_id: 'pool-5' },
      { match_id: 'p5-b1' },
    ];
    const { check } = await prepareIn({ ...FOUR, duties }, 3);
    expect(check.poolsGone).toEqual([{ name: 'Pool 8', tier: null }]);
    expect(check.dutiesGone).toBe(3);
  });

  it('counts those of the bouts too many of a Pool that stays, with no other line for them', async () => {
    const three = { ...FOUR, round2: { pools: pools(3, 8) } };
    // Pool 5 falls from 28 bouts to 15; none has a time or a piste.
    const duties = [{ match_id: 'p5-b15' }, { match_id: 'p5-b16' }, { pool_id: 'pool-5' }];
    const { check } = await prepareIn({ ...three, duties }, 4);
    expect(check).toMatchObject({ poolsGone: [], placedBoutsGone: 0, dutiesGone: 1 });
  });

  // A locked duty is a `confirmed` one (the referee board's lock, `assignment-board.service.ts`).
  it('counts a duty that stands, locked (confirmed) or not, and never one that does not', async () => {
    const duties = [...ACTIVE, 'declined', 'removed'].map((status) => ({
      pool_id: 'pool-8',
      status,
    }));
    expect((await prepareIn({ ...FOUR, duties }, 3)).check.dutiesGone).toBe(3);
  });

  it('asks for the Pools and bouts that go alone, by their ids, 200 at most in one read', async () => {
    const { db } = await prepareIn(
      {
        ...FOUR,
        entrants: 60,
        cuts: [{ goOn: 60, by: 'overall' }],
        round2: { pools: pools(4, 15) },
      },
      1,
    );
    expect(selectsFor(db.from, 'referee_assignments')).toEqual(['id', 'id', 'id']);
    const asked = filtersFor(db.from, 'referee_assignments', 'in');
    const ids = asked.filter(([column]) => column !== 'status') as Array<[string, string[]]>;
    // Pools 6 to 8 go with their 315 bouts; Pool 5 stays.
    expect(ids.map(([column, list]) => [column, list.length])).toEqual([
      ['pool_id', 3],
      ['match_id', 200],
      ['match_id', 115],
    ]);
    expect(ids[0]![1]).toEqual(['pool-6', 'pool-7', 'pool-8']);
    expect(asked.filter(([column]) => column === 'status')).toEqual(
      Array.from({ length: 3 }, () => ['status', ACTIVE]),
    );
  });

  it('reads no duty when nothing goes', async () => {
    const { db, check } = await prepareIn({ ...FOUR, duties: [{ pool_id: 'pool-5' }] }, 4);
    expect(check.dutiesGone).toBe(0);
    expect(queriedTables(db.from)).not.toContain('referee_assignments');
  });
});

describe('the duties that go with a draw', () => {
  const DRAWN_AT = '2026-12-19T13:00:00.123456+00:00';
  const ASK: DrawRoundDto = { how: 'balanced', keepMetApart: false, keepClubsApart: false };

  it('again: a bout whose names change keeps its duty, one that goes does not', async () => {
    const { draw } = drawDb({
      entrants: 12,
      cuts: [{ goOn: null, by: 'overall' }],
      out: entrantIds(1),
      round2: { pools: pools(2, 6), drawnAt: DRAWN_AT },
      // 11 go on: Pool 6 falls from 15 bouts to 10.
      duties: [{ match_id: 'p6-b1' }, { match_id: 'p6-b11' }, { pool_id: 'pool-6' }],
    });
    const check = await draw.checkDraw(T, 2, { ...ASK, again: { drawnAt: DRAWN_AT } }, 'u-1');
    expect(check).toMatchObject({ poolsGone: [], dutiesGone: 1 });
  });
});
