/**
 * Who goes on after a pool round (`who-goes-on.ts`; spec "Who goes on, around the cut", decision
 * 49). Pools are written best first; a name followed by `=` is level with the one above it (in its
 * Pool, or in the ranking over the rounds). The ranking's rank is the row's position.
 */
import { describe, expect, it } from 'vitest';
import type { RoundCut } from '../pool-rounds';
import { buildCrossPoolSnakeRanking } from './bracket-r1-seeding';
import { PickDoesNotFit, whoGoesOn, type GoOnInput } from './who-goes-on';

const strip = (name: string) => name.replace(/=$/, '');
const rowsOf = (names: readonly string[]) =>
  names.map((name) => ({ entrantId: strip(name), levelWithAbove: name.endsWith('=') }));

/** The ranking over the rounds, best first. */
const orderOf = (names: readonly string[]) =>
  rowsOf(names).map((row, i) => ({ ...row, rank: i + 1 }));

/** Each Pool `P1`, `P2`, … best first. */
const poolsOf = (...pools: ReadonlyArray<readonly string[]>) =>
  pools.map((names, i) => ({ poolId: `P${i + 1}`, rows: rowsOf(names) }));

const overall = (goOn: number | null): RoundCut => ({ goOn, by: 'overall', tiers: null });
const byPlace = (goOn: number | null): RoundCut => ({ goOn, by: 'by-pool-place', tiers: null });

const input = (over: Partial<GoOnInput> & Pick<GoOnInput, 'order' | 'cut'>): GoOnInput => ({
  byPool: [],
  out: new Set(),
  ...over,
});

/**
 * Four Pools of four. The fourths are ranked b4, a4, d4, c4: by Pool order (today's rule for the
 * bracket, every even place reversed) the last two seats would go to d4 and c4.
 */
const FOUR_POOLS = poolsOf(
  ['a1', 'a2', 'a3', 'a4'],
  ['b1', 'b2', 'b3', 'b4'],
  ['c1', 'c2', 'c3', 'c4'],
  ['d1', 'd2', 'd3', 'd4'],
);
const FOUR_ORDER = orderOf([
  'a1',
  'b1',
  'c1',
  'd1',
  'a2',
  'b2',
  'c2',
  'd2',
  'a3',
  'b3',
  'c3',
  'd3',
  'b4',
  'a4',
  'd4',
  'c4',
]);
const THREE_OF_EACH = ['a1', 'b1', 'c1', 'd1', 'a2', 'b2', 'c2', 'd2', 'a3', 'b3', 'c3', 'd3'];

describe('by Pool place: the last seats go to the best of that place (decision 49)', () => {
  it('14 from 4 Pools: three of each, then the two best fourths', () => {
    const goOn = whoGoesOn(input({ order: FOUR_ORDER, byPool: FOUR_POOLS, cut: byPlace(14) }));
    expect(goOn.entrantIds).toEqual([...THREE_OF_EACH, 'b4', 'a4']);
    expect(goOn.poolPlaces).toEqual({ whole: 3, shared: 4 });
    expect(goOn.ties).toEqual([]);
    expect(goOn.lastRank).toBe(14);
  });

  it('the bracket reads the same rule: the cross-Pool order with the ranking takes them too', () => {
    const pools = FOUR_POOLS.map((pool) => ({
      poolId: pool.poolId,
      rows: pool.rows.map((row, i) => ({ rank: i + 1, entrantId: row.entrantId })),
    }));
    const rank = new Map(FOUR_ORDER.map((row) => [row.entrantId, row.rank]));
    const seated = buildCrossPoolSnakeRanking(pools, rank).slice(0, 14);
    expect(seated.map((row) => row.entrantId).slice(12)).toEqual(['b4', 'a4']);
    // Without the ranking, the place keeps the Pools' order, as before.
    expect(
      buildCrossPoolSnakeRanking(pools)
        .slice(12, 14)
        .map((row) => row.entrantId),
    ).toEqual(['d4', 'c4']);
  });

  it('12 from 4 Pools: whole places, no place shared', () => {
    const goOn = whoGoesOn(input({ order: FOUR_ORDER, byPool: FOUR_POOLS, cut: byPlace(12) }));
    expect(goOn.entrantIds).toEqual(THREE_OF_EACH);
    expect(goOn.poolPlaces).toEqual({ whole: 3, shared: null });
  });

  it('an out Fighter leaves her Pool first, and its places close up', () => {
    const out = new Set(['a2']);
    const goOn = whoGoesOn(input({ order: FOUR_ORDER, byPool: FOUR_POOLS, cut: byPlace(12), out }));
    // Pool 1 is a1, a3, a4 now: its "third" is a4.
    expect(goOn.entrantIds).toEqual([
      'a1',
      'b1',
      'c1',
      'd1',
      'b2',
      'c2',
      'd2',
      'a3',
      'b3',
      'c3',
      'd3',
      'a4',
    ]);
  });
});

describe('overall: the best of all the Pools together', () => {
  const EIGHT = orderOf(['f1', 'f2', 'f3', 'f4', 'f5', 'f6', 'f7', 'f8']);

  it('everyone still in when nobody is cut', () => {
    const goOn = whoGoesOn(input({ order: EIGHT, cut: overall(null), out: new Set(['f2']) }));
    expect(goOn).toEqual({
      entrantIds: ['f1', 'f3', 'f4', 'f5', 'f6', 'f7', 'f8'],
      ties: [],
      lastRank: null,
      poolPlaces: null,
      provisional: ['f1', 'f3', 'f4', 'f5', 'f6', 'f7', 'f8'],
    });
  });

  // S2 part 3: who would go on before the pick, for the bracket, which never waits.
  it('provisional: the tie settled by the order, while the pick waits', () => {
    const tied = orderOf(['f1', 'f2', 'f3', 'f4=', 'f5', 'f6', 'f7', 'f8']);
    const goOn = whoGoesOn(input({ order: tied, cut: overall(3) }));
    expect(goOn.entrantIds).toEqual([]);
    expect(goOn.provisional).toEqual(['f1', 'f2', 'f3']);
  });

  it('an out Fighter at the cut gives her place to the next one', () => {
    const goOn = whoGoesOn(input({ order: EIGHT, cut: overall(4), out: new Set(['f3']) }));
    expect(goOn.entrantIds).toEqual(['f1', 'f2', 'f4', 'f5']);
    expect(goOn.lastRank).toBe(5);
  });

  it('fewer still in than the places: all of them', () => {
    const goOn = whoGoesOn(input({ order: orderOf(['f1', 'f2', 'f3']), cut: overall(4) }));
    expect(goOn.entrantIds).toEqual(['f1', 'f2', 'f3']);
    expect(goOn.lastRank).toBeNull();
  });

  it('a tie of three for two places waits for the pick, then the pick decides', () => {
    const order = orderOf(['f1', 'f2', 'f3', 'f4=', 'f5=', 'f6', 'f7', 'f8']);
    const waiting = whoGoesOn(input({ order, cut: overall(4) }));
    expect(waiting.entrantIds).toEqual([]);
    expect(waiting.ties).toEqual([{ poolId: null, places: 2, entrantIds: ['f3', 'f4', 'f5'] }]);
    expect(waiting.lastRank).toBe(4);

    const picked = whoGoesOn(input({ order, cut: overall(4), pick: ['f5', 'f3'] }));
    expect(picked.entrantIds).toEqual(['f1', 'f2', 'f3', 'f5']);
    expect(picked.ties).toEqual([]);
  });

  it('the same tie with two names swapped: the alphabet never decides (Done when 13)', () => {
    const a = whoGoesOn(input({ order: orderOf(['x', 'ann', 'bob=', 'y']), cut: overall(2) }));
    const b = whoGoesOn(input({ order: orderOf(['x', 'bob', 'ann=', 'y']), cut: overall(2) }));
    expect(a.ties[0]!.entrantIds.sort()).toEqual(['ann', 'bob']);
    expect(b.ties[0]!.entrantIds.sort()).toEqual(['ann', 'bob']);
  });

  it('a tie above or below the cut is no tie at the cut', () => {
    const above = orderOf(['f1', 'f2=', 'f3', 'f4', 'f5', 'f6']);
    const below = orderOf(['f1', 'f2', 'f3', 'f4', 'f5', 'f6=']);
    expect(whoGoesOn(input({ order: above, cut: overall(3) })).ties).toEqual([]);
    expect(whoGoesOn(input({ order: below, cut: overall(3) })).ties).toEqual([]);
  });

  it('a pick that does not fit the tie is refused', () => {
    const order = orderOf(['f1', 'f2', 'f3', 'f4=', 'f5']);
    const run = (pick: string[]) => () => whoGoesOn(input({ order, cut: overall(3), pick }));
    expect(run(['f3', 'f4'])).toThrow(PickDoesNotFit);
    expect(run(['f1'])).toThrow(PickDoesNotFit);
    expect(run(['f4'])).not.toThrow();
    // No tie at all: a stored pick no longer fits (a result was corrected since).
    const clear = orderOf(['f1', 'f2', 'f3', 'f4', 'f5']);
    expect(() => whoGoesOn(input({ order: clear, cut: overall(3), pick: ['f3'] }))).toThrow(
      PickDoesNotFit,
    );
    expect(() => whoGoesOn(input({ order: clear, cut: overall(3), pick: [] }))).not.toThrow();
  });
});

describe('by Pool place: a tie inside a Pool, and between Pools', () => {
  it('12 from 4 Pools, the 3rd and the 4th of Pool 2 level: a tie of two for one place', () => {
    const pools = poolsOf(
      ['a1', 'a2', 'a3', 'a4'],
      ['b1', 'b2', 'b3', 'b4='],
      ['c1', 'c2', 'c3', 'c4'],
      ['d1', 'd2', 'd3', 'd4'],
    );
    const goOn = whoGoesOn(input({ order: FOUR_ORDER, byPool: pools, cut: byPlace(12) }));
    expect(goOn.ties).toEqual([{ poolId: 'P2', places: 1, entrantIds: ['b3', 'b4'] }]);
    expect(goOn.entrantIds).toEqual([]);
    const picked = whoGoesOn(
      input({ order: FOUR_ORDER, byPool: pools, cut: byPlace(12), pick: ['b4'] }),
    );
    expect(picked.entrantIds).toContain('b4');
    expect(picked.entrantIds).not.toContain('b3');
  });

  it('14 from 4 Pools, two fourths level with a fifth between them in the ranking: a tie', () => {
    const pools = poolsOf(
      ['a1', 'a2', 'a3', 'a4', 'a5'],
      ['b1', 'b2', 'b3', 'b4', 'b5'],
      ['c1', 'c2', 'c3', 'c4', 'c5'],
      ['d1', 'd2', 'd3', 'd4', 'd5'],
    );
    const order = orderOf([...THREE_OF_EACH, 'b4', 'a4', 'd5=', 'c4=', 'd4', 'a5', 'b5', 'c5']);
    const goOn = whoGoesOn(input({ order, byPool: pools, cut: byPlace(14) }));
    expect(goOn.ties).toEqual([{ poolId: null, places: 1, entrantIds: ['a4', 'c4'] }]);
    expect(goOn.poolPlaces).toEqual({ whole: 3, shared: 4 });
  });

  it('Pools 2 and 3 each with a tie: two ties, and a pick of two from Pool 2 is refused', () => {
    const pools = poolsOf(
      ['a1', 'a2', 'a3', 'a4'],
      ['b1', 'b2', 'b3', 'b4='],
      ['c1', 'c2', 'c3', 'c4='],
      ['d1', 'd2', 'd3', 'd4'],
    );
    const at = (pick?: string[]) =>
      whoGoesOn(input({ order: FOUR_ORDER, byPool: pools, cut: byPlace(12), pick }));
    expect(at().ties).toEqual([
      { poolId: 'P2', places: 1, entrantIds: ['b3', 'b4'] },
      { poolId: 'P3', places: 1, entrantIds: ['c3', 'c4'] },
    ]);
    expect(() => at(['b3', 'b4'])).toThrow(PickDoesNotFit);
    expect(at(['b4', 'c3']).entrantIds).toEqual([
      'a1',
      'b1',
      'c1',
      'd1',
      'a2',
      'b2',
      'c2',
      'd2',
      'a3',
      'c3',
      'd3',
      'b4',
    ]);
  });

  it('one tie in a Pool beside one between Pools', () => {
    const pools = poolsOf(
      ['a1', 'a2', 'a3', 'a4'],
      ['b1', 'b2', 'b3', 'b4'],
      ['c1', 'c2', 'c3', 'c4='],
      ['d1', 'd2', 'd3', 'd4'],
    );
    const order = orderOf([...THREE_OF_EACH, 'b4', 'a4', 'd4=', 'c4']);
    const goOn = whoGoesOn(input({ order, byPool: pools, cut: byPlace(14) }));
    expect(goOn.ties).toEqual([
      { poolId: 'P3', places: 1, entrantIds: ['c3', 'c4'] },
      { poolId: null, places: 1, entrantIds: ['a4', 'd4'] },
    ]);
  });

  it('a Fighter in both ties: one tie over all of them, between Pools', () => {
    // Pool 1's third and fourth are level, and its fourth is level with Pool 3's for the last
    // seat: either of a3 or a4 may be the third, and the fourth meets c4.
    const pools = poolsOf(
      ['a1', 'a2', 'a3', 'a4='],
      ['b1', 'b2', 'b3', 'b4'],
      ['c1', 'c2', 'c3', 'c4'],
      ['d1', 'd2', 'd3', 'd4'],
    );
    const order = orderOf([...THREE_OF_EACH, 'b4', 'c4', 'a4=', 'd4']);
    const goOn = whoGoesOn(input({ order, byPool: pools, cut: byPlace(14) }));
    expect(goOn.ties).toEqual([{ poolId: null, places: 2, entrantIds: ['a3', 'c4', 'a4'] }]);
  });
});

/**
 * Pool 1: Ann 1st, Bob 2nd and withdrawn, Carl level with Bob. Pool 2: Eve, Fay. Two seats, by Pool
 * place. Carl's "level with the one above" spoke of Bob; read as one about Ann, it asked who of Ann and
 * Carl goes on, and no answer could settle it.
 */
it('by Pool place, a Fighter level with one who is out is not level with the one above both', () => {
  const pool = (poolId: string, ...rows: Array<[string, boolean]>) => ({
    poolId,
    rows: rows.map(([entrantId, levelWithAbove]) => ({ entrantId, levelWithAbove })),
  });
  const order = ['ann', 'eve', 'bob', 'carl', 'fay'].map((entrantId, i) => ({
    entrantId,
    rank: i + 1,
    levelWithAbove: entrantId === 'carl',
  }));
  const ask = {
    order,
    byPool: [
      pool('p1', ['ann', false], ['bob', false], ['carl', true]),
      pool('p2', ['eve', false], ['fay', false]),
    ],
    cut: { goOn: 2, by: 'by-pool-place' as const, tiers: null },
  };

  const answer = whoGoesOn({ ...ask, out: new Set(['bob']) });

  expect(answer.ties).toEqual([]);
  expect(answer.entrantIds).toEqual(['ann', 'eve']);
  // Ann out instead: Bob is first, and Carl is level with him.
  expect(whoGoesOn({ ...ask, out: new Set(['ann']) }).ties).toEqual([
    { poolId: 'p1', places: 1, entrantIds: ['bob', 'carl'] },
  ]);
});
