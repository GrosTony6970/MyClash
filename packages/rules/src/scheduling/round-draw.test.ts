/**
 * The Pools of a new pool round (`round-draw.ts`; S2 part 2, Task 9). Fighters `f1`… are named in
 * ranking order: `f1` is the best of the round before.
 */
import { describe, expect, it } from 'vitest';
import { pairKey } from './pair-key';
import { computeCost } from './local-search';
import { drawRound, searchRound, type RoundDrawInput } from './round-draw';
import { shuffledWith } from './shuffled-with';
import { computePoolSizes } from './snake-seeding';

const field = (count: number, clubOf: (i: number) => string | null = () => null) =>
  Array.from({ length: count }, (_, i) => ({ entrantId: `f${i + 1}`, clubId: clubOf(i) }));

const input = (
  over: Partial<RoundDrawInput> & Pick<RoundDrawInput, 'entrants'>,
): RoundDrawInput => ({
  sizes: computePoolSizes(over.entrants.length, 2),
  how: 'balanced',
  met: null,
  keepClubsApart: false,
  seed: 7,
  ...over,
});

const ranks = (pool: readonly string[]) => pool.map((id) => Number(id.slice(1)));

/**
 * The seeds of the 40-Fighter draw test. Of seeds 1 to 40, the random search alone stops short of a
 * cheaper swap at 2 and 23 (23 is the simulation's find); 1 and 3 never did. Each seed checks about
 * 650 swaps: all 40 took 10 s on CI, over the 5 s a test may take.
 */
const SEEDS = [1, 2, 3, 23];

describe('computePoolSizes', () => {
  it('14 in 4: 4, 4, 3, 3', () => {
    expect(computePoolSizes(14, 4)).toEqual([4, 4, 3, 3]);
  });

  it('every count from 4 to 60 in every number of Pools: one apart at most, the short ones last', () => {
    for (let count = 4; count <= 60; count++) {
      for (let pools = 1; pools <= Math.floor(count / 2); pools++) {
        const sizes = computePoolSizes(count, pools);
        const name = `${count} in ${pools}`;
        expect(
          sizes.reduce((a, b) => a + b, 0),
          name,
        ).toBe(count);
        expect(Math.max(...sizes) - Math.min(...sizes), name).toBeLessThanOrEqual(1);
        expect(
          [...sizes].sort((a, b) => b - a),
          name,
        ).toEqual(sizes);
      }
    }
  });
});

describe('drawRound', () => {
  it('seats each Fighter once, and loses none', () => {
    const entrants = field(23, (i) => `club-${i % 5}`);
    const { pools } = drawRound(
      input({ entrants, sizes: computePoolSizes(23, 4), keepClubsApart: true }),
    );
    expect(pools.map((pool) => pool.length)).toEqual([6, 6, 6, 5]);
    expect(pools.flat().sort()).toEqual(entrants.map((e) => e.entrantId).sort());
  });

  it('balanced, 8 in 2: each row snakes over the Pools', () => {
    const { pools } = drawRound(input({ entrants: field(8), sizes: [4, 4] }));
    expect(pools.map(ranks)).toEqual([
      [1, 4, 5, 8],
      [2, 3, 6, 7],
    ]);
  });

  it('balanced, 14 in 4: the last, short row goes to the first Pools', () => {
    const { pools } = drawRound(input({ entrants: field(14), sizes: computePoolSizes(14, 4) }));
    expect(pools.map(ranks)).toEqual([
      [1, 8, 9, 13],
      [2, 7, 10, 14],
      [3, 6, 11],
      [4, 5, 12],
    ]);
  });

  it('balanced, 24 in 4: the four best in four Pools', () => {
    const { pools } = drawRound(input({ entrants: field(24), sizes: computePoolSizes(24, 4) }));
    expect(pools.map((pool) => ranks(pool)[0])).toEqual([1, 2, 3, 4]);
  });

  it('by strength, 14 in 3: Pool 3 holds the short four, ranks 11 to 14', () => {
    const { pools } = drawRound(
      input({ entrants: field(14), sizes: computePoolSizes(14, 3), how: 'by-strength' }),
    );
    expect(pools.map(ranks)).toEqual([
      [1, 2, 3, 4, 5],
      [6, 7, 8, 9, 10],
      [11, 12, 13, 14],
    ]);
  });

  it('by strength, clubs apart: a Fighter moves one Pool at most', () => {
    // Pairs of one club fill each Pool: only swaps with a neighbouring Pool part them cheaply.
    const entrants = field(12, (i) => `club-${Math.floor(i / 2)}`);
    const { pools } = drawRound(
      input({ entrants, sizes: [4, 4, 4], how: 'by-strength', keepClubsApart: true }),
    );
    pools.forEach((pool, p) => {
      for (const rank of ranks(pool))
        expect(Math.abs(Math.floor((rank - 1) / 4) - p)).toBeLessThanOrEqual(1);
    });
  });

  it('a pair that met is parted when a neighbour can swap, and never counted then', () => {
    // Balanced, 8 in 2: f1 and f4 start in Pool 1; f4 and f3 share a row and can swap for free.
    const met = new Set([pairKey('f1', 'f4')]);
    const draw = drawRound(input({ entrants: field(8), sizes: [4, 4], met }));
    expect(draw.pools.some((pool) => pool.includes('f1') && pool.includes('f4'))).toBe(false);
    expect(draw.repeatedBouts).toBe(0);
  });

  it('pairs that met are kept, and counted, when no swap can part them: never a refusal', () => {
    // By strength, three Pools of two, and all six have met each other: every swap moves a
    // Fighter from her row and parts nobody.
    const six = field(6).map((e) => e.entrantId);
    const met = new Set(six.flatMap((a) => six.filter((b) => a < b).map((b) => pairKey(a, b))));
    const draw = drawRound(
      input({ entrants: field(6), sizes: [2, 2, 2], how: 'by-strength', met }),
    );
    expect(draw.pools.map(ranks)).toEqual([
      [1, 2],
      [3, 4],
      [5, 6],
    ]);
    expect(draw.repeatedBouts).toBe(3);
  });

  it('a pair that met is parted by a neighbour swap, by strength too', () => {
    // f3 and f4 met; f4 and f5 are neighbours (one Pool apart): swapping them (60) parts the pair.
    const met = new Set([pairKey('f3', 'f4')]);
    const draw = drawRound(
      input({ entrants: field(6), sizes: [2, 2, 2], how: 'by-strength', met }),
    );
    expect(draw.repeatedBouts).toBe(0);
    expect(draw.pools[0]).toEqual(['f1', 'f2']);
  });

  it('40 Fighters of 8 clubs in 6 Pools: the draw ends where no swap lowers its cost', () => {
    const entrants = field(40, (i) => `club-${i % 8}`);
    const stopsShort = (seed: number) => {
      const search = searchRound(
        input({ entrants, sizes: computePoolSizes(40, 6), keepClubsApart: true, seed }),
      );
      const cost = (slots: typeof search.slots) =>
        computeCost(slots, search.fighters, search.poolCount, search.settings, search.costs);
      const now = cost(search.slots);
      const { slots } = search;
      return slots.some((a, i) =>
        slots.slice(i + 1).some((b, k) => {
          if (a.poolIndex === b.poolIndex) return false;
          const swapped = [...slots];
          swapped[i] = { ...b, entrantId: a.entrantId };
          swapped[i + 1 + k] = { ...a, entrantId: b.entrantId };
          return cost(swapped) < now;
        }),
      );
    };
    expect(SEEDS.filter(stopsShort)).toEqual([]);
  });

  it('the same seed draws the same Pools', () => {
    const entrants = field(30, (i) => `club-${i % 4}`);
    const ask = input({ entrants, sizes: computePoolSizes(30, 5), keepClubsApart: true, seed: 11 });
    expect(drawRound(ask)).toEqual(drawRound(ask));
  });
});

/** "At random" (rulings 1428, 1429, 1436): the field placed by a seeded shuffle, not by rank. */
describe('drawRound at random', () => {
  const twelve = field(12);
  const sizes = computePoolSizes(12, 3);
  const random = (over: Partial<RoundDrawInput> = {}) =>
    drawRound(input({ entrants: twelve, sizes, how: 'random', ...over }));
  const members = (pools: string[][]) => pools.map((pool) => [...pool].sort());

  it('one seed draws one set of Pools; another seed another', () => {
    expect(random({ seed: 3 })).toEqual(random({ seed: 3 }));
    expect(members(random({ seed: 3 }).pools)).not.toEqual(members(random({ seed: 4 }).pools));
  });

  it('deals the field sorted by id, then shuffled, as balanced deals a ranking', () => {
    const byId = [...twelve].sort((a, b) => a.entrantId.localeCompare(b.entrantId));
    const dealt = drawRound(
      input({ entrants: shuffledWith(byId, 5), sizes, how: 'balanced', seed: 5 }),
    );
    expect(members(random({ seed: 5 }).pools)).toEqual(members(dealt.pools));
  });

  it('the ranking order places nobody: the same field in another order draws the same Pools', () => {
    const corrected = [twelve[1]!, twelve[0]!, ...twelve.slice(2).reverse()];
    expect(members(random({ seed: 9 }).pools)).toEqual(
      members(drawRound(input({ entrants: corrected, sizes, how: 'random', seed: 9 })).pools),
    );
  });

  it('a draw again after a correction swapped who goes on: only the newcomer takes a seat', () => {
    // 8 in 2 Pools; round 2 drawn at random with t04, then a correction puts t99 in its place.
    const before = Array.from({ length: 8 }, (_, i) => ({
      entrantId: `t0${i + 1}`,
      clubId: null,
    }));
    const after = before.map((e) => (e.entrantId === 't04' ? { ...e, entrantId: 't99' } : e));
    const sizes8 = computePoolSizes(8, 2);
    const first = drawRound(input({ entrants: before, sizes: sizes8, how: 'random', seed: 42 }));
    const again = drawRound(
      input({
        entrants: after,
        sizes: sizes8,
        how: 'random',
        seed: 42,
        previous: before.map((e) => e.entrantId),
      }),
    );
    const poolOf = (pools: string[][], id: string) => pools.findIndex((p) => p.includes(id));
    for (const stayed of after.filter((e) => e.entrantId !== 't99')) {
      expect(poolOf(again.pools, stayed.entrantId)).toBe(poolOf(first.pools, stayed.entrantId));
    }
    expect(poolOf(again.pools, 't99')).toBe(poolOf(first.pools, 't04'));
  });

  it('still parts a pair that met', () => {
    const together = random({ seed: 5 }).pools.find((pool) => pool.length > 1)!;
    const met = new Set([pairKey(together[0]!, together[1]!)]);
    expect(random({ seed: 5, met }).repeatedBouts).toBe(0);
  });

  it('lists each Pool best first, by the ranking it was given', () => {
    for (const pool of random({ seed: 2 }).pools) {
      expect(ranks(pool)).toEqual([...ranks(pool)].sort((a, b) => a - b));
    }
  });
});
