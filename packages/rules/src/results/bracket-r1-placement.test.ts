import { describe, expect, it } from 'vitest';
import { doubleElimBracket } from '../scheduling/double-elim';
import { singleElimBracket } from '../scheduling/single-elim';
import {
  buildCrossPoolSnakeRanking,
  placePoolQualifiers,
  seedLayoutOf,
  type PoolRanking,
  type SeedLayout,
} from './bracket-r1-seeding';

// Ruling 1392: Pool-mates apart in round 1 when it can be avoided, by Pool
// place only. The worked examples E1-E16 of slice 10's plan (Call 9), each
// whole. "Pk-x" is Pool k's place x, written `Pkx` here (P1a = Pool 1's 1st).

type Generated = { round: number; position: number; homeSource: string; awaySource: string };

/** The layout of a generated bracket, through the refs a stored slot carries. */
function layoutOf(slots: readonly Generated[]): SeedLayout {
  return seedLayoutOf(
    slots.map((s) => ({
      round: s.round,
      position: s.position,
      sourceARef: s.homeSource,
      sourceBRef: s.awaySource,
    })),
  );
}

/** A layout as three plain objects, so a whole-layout assertion reads as a table. */
function view(layout: SeedLayout) {
  return {
    halves: Object.fromEntries(layout.halfOf),
    opponents: Object.fromEntries(layout.opponentOf),
    playIns: Object.fromEntries(layout.playInOf),
  };
}

const LETTERS = 'abcdefgh';

/** Pools of the given sizes; Pool k's place x is `Pk` + the x-th letter. */
function poolsOf(...sizes: number[]): PoolRanking[] {
  return sizes.map((size, k) => ({
    poolId: `P${k + 1}`,
    rows: Array.from({ length: size }, (_, i) => ({
      rank: i + 1,
      entrantId: `P${k + 1}${LETTERS[i]}`,
    })),
  }));
}

/** Who a bracket of `seats` takes: the first rows of the cross-Pool order. */
function firstOf(pools: PoolRanking[], seats: number): Set<string> {
  const order = buildCrossPoolSnakeRanking(pools).slice(0, seats);
  return new Set(order.map((row) => row.entrantId));
}

/** Seeds 1, 2, … as the placement answers them. */
function seeds(...ids: string[]) {
  return ids.map((entrantId, i) => ({ rank: i + 1, entrantId }));
}

/** The placement's seeds, its search exhaustive (the default budget is never reached here). */
function placed(pools: PoolRanking[], seated: Set<string>, slots: readonly Generated[]) {
  const placement = placePoolQualifiers(pools, seated, layoutOf(slots));
  expect(placement.exhaustive).toBe(true);
  return placement.seeds;
}

function place(pools: PoolRanking[], seats: number, slots: readonly Generated[]) {
  return placed(pools, firstOf(pools, seats), slots);
}

const T = 'top';
const B = 'bottom';

describe('seedLayoutOf', () => {
  it('a bracket of 4: halves {1, 4} | {2, 3}, 1 v 4 and 2 v 3', () => {
    expect(view(layoutOf(singleElimBracket(4).slots))).toEqual({
      halves: { 1: T, 4: T, 2: B, 3: B },
      opponents: { 1: 4, 4: 1, 2: 3, 3: 2 },
      playIns: {},
    });
  });

  it('a bracket of 8: halves {1, 8, 4, 5} | {2, 7, 3, 6}', () => {
    expect(view(layoutOf(singleElimBracket(8).slots))).toEqual({
      halves: { 1: T, 8: T, 4: T, 5: T, 2: B, 7: B, 3: B, 6: B },
      opponents: { 1: 8, 8: 1, 4: 5, 5: 4, 2: 7, 7: 2, 3: 6, 6: 3 },
      playIns: {},
    });
  });

  it('a bracket of 16: halves {1, 16, 8, 9, 4, 13, 5, 12} | the rest', () => {
    const pairs = [
      [1, 16],
      [8, 9],
      [4, 13],
      [5, 12],
      [2, 15],
      [7, 10],
      [3, 14],
      [6, 11],
    ];
    const halves: Record<number, string> = {};
    const opponents: Record<number, number> = {};
    pairs.forEach(([a, b], i) => {
      halves[a!] = halves[b!] = i < 4 ? T : B;
      opponents[a!] = b!;
      opponents[b!] = a!;
    });
    expect(view(layoutOf(singleElimBracket(16).slots))).toEqual({
      halves,
      opponents,
      playIns: {},
    });
  });

  it('a play-in of 6: a play-in seed takes the half of the round-1 slot its winner feeds', () => {
    // R0P1 = 3 v 6 feeds seed 2's slot (bottom), R0P2 = 4 v 5 feeds seed 1's (top).
    expect(view(layoutOf(singleElimBracket(6).slots))).toEqual({
      halves: { 1: T, 4: T, 5: T, 2: B, 3: B, 6: B },
      opponents: { 3: 6, 6: 3, 4: 5, 5: 4 },
      playIns: { 1: [4, 5], 2: [3, 6] },
    });
  });

  it('a play-in of 10: seeds 1 and 2 face a play-in winner, so they have no opponent', () => {
    expect(view(layoutOf(singleElimBracket(10).slots))).toEqual({
      halves: { 1: T, 8: T, 9: T, 4: T, 5: T, 2: B, 7: B, 10: B, 3: B, 6: B },
      opponents: { 7: 10, 10: 7, 8: 9, 9: 8, 4: 5, 5: 4, 3: 6, 6: 3 },
      playIns: { 1: [8, 9], 2: [7, 10] },
    });
  });

  it('a legacy bracket of 8 for 6: seeds 1 and 2 face a bye, seeds 7 and 8 are no seed', () => {
    expect(view(layoutOf(singleElimBracket(6, { bracketSize: 8 }).slots))).toEqual({
      halves: { 1: T, 4: T, 5: T, 2: B, 3: B, 6: B },
      opponents: { 4: 5, 5: 4, 3: 6, 6: 3 },
      playIns: {},
    });
  });

  it('double elimination of 8: round 1 is WB round 1 (the losers bracket starts later)', () => {
    expect(view(layoutOf(doubleElimBracket(8).slots))).toEqual(
      view(layoutOf(singleElimBracket(8).slots)),
    );
  });

  it('double elimination with a play-in reads the `WBR0P` ref', () => {
    expect(view(layoutOf(doubleElimBracket(6).slots))).toEqual(
      view(layoutOf(singleElimBracket(6).slots)),
    );
  });

  it('double elimination of 16 cut to a bracket of 8 reads as a single bracket of 16', () => {
    // Every round-1 side is a play-in winner: no direct seed, so no play-in to count.
    const cut = view(layoutOf(doubleElimBracket(16, { bracketSize: 8 }).slots));
    expect(cut).toEqual(view(layoutOf(singleElimBracket(16).slots)));
    expect(cut.playIns).toEqual({});
  });

  it('a bracket of 3: round 1 has one slot, so there are no halves', () => {
    expect(view(layoutOf(singleElimBracket(3).slots))).toEqual({
      halves: {},
      opponents: { 2: 3, 3: 2 },
      playIns: { 1: [2, 3] },
    });
  });
});

describe('placePoolQualifiers: the worked examples (ruling 1392)', () => {
  it('E1: 2 Pools, 4 seats: P1a–P2b, P2a–P1b (today P1a–P1b, P2a–P2b)', () => {
    const pools = poolsOf(2, 2);
    expect(place(pools, 4, singleElimBracket(4).slots)).toEqual(seeds('P1a', 'P2a', 'P1b', 'P2b'));
  });

  it('E2: 2 Pools, 8 seats: no Pool-mates in round 1', () => {
    // 1 v 8 P1a–P2d, 4 v 5 P2b–P1c, 2 v 7 P2a–P1d, 3 v 6 P1b–P2c.
    expect(place(poolsOf(4, 4), 8, singleElimBracket(8).slots)).toEqual(
      seeds('P1a', 'P2a', 'P1b', 'P2b', 'P1c', 'P2c', 'P1d', 'P2d'),
    );
  });

  it('E3: 2 Pools, 16 seats (today every bout is two Pool-mates)', () => {
    expect(place(poolsOf(8, 8), 16, singleElimBracket(16).slots)).toEqual(
      seeds(
        ...['P1a', 'P2a', 'P1b', 'P2b', 'P1c', 'P2c', 'P2d', 'P1d'],
        ...['P2e', 'P1e', 'P1f', 'P2f', 'P1g', 'P2g', 'P1h', 'P2h'],
      ),
    );
  });

  it('E4: 3 Pools, 4 seats: P1a–P3b, P2a–P3a, the order as it is', () => {
    const pools = poolsOf(2, 2, 2);
    const placed = place(pools, 4, singleElimBracket(4).slots);
    expect(placed).toEqual(seeds('P1a', 'P2a', 'P3a', 'P3b'));
    expect(placed).toEqual(buildCrossPoolSnakeRanking(pools).slice(0, 4));
  });

  it('E5: 3 Pools, 8 seats: the order as it is', () => {
    const pools = poolsOf(3, 3, 3);
    const placed = place(pools, 8, singleElimBracket(8).slots);
    expect(placed).toEqual(seeds('P1a', 'P2a', 'P3a', 'P3b', 'P2b', 'P1b', 'P1c', 'P2c'));
    expect(placed).toEqual(buildCrossPoolSnakeRanking(pools).slice(0, 8));
  });

  it('E6: 3 Pools, 16 seats: the order as it is', () => {
    const pools = poolsOf(6, 6, 6);
    const placed = place(pools, 16, singleElimBracket(16).slots);
    expect(placed).toEqual(
      seeds(
        ...['P1a', 'P2a', 'P3a', 'P3b', 'P2b', 'P1b', 'P1c', 'P2c'],
        ...['P3c', 'P3d', 'P2d', 'P1d', 'P1e', 'P2e', 'P3e', 'P3f'],
      ),
    );
    expect(placed).toEqual(buildCrossPoolSnakeRanking(pools).slice(0, 16));
  });

  it('E7: 4 Pools, 8 seats: P1a–P2b, P4a–P3b, P2a–P1b, P3a–P4b', () => {
    expect(place(poolsOf(2, 2, 2, 2), 8, singleElimBracket(8).slots)).toEqual(
      seeds('P1a', 'P2a', 'P3a', 'P4a', 'P3b', 'P4b', 'P1b', 'P2b'),
    );
  });

  it('E8: 4 Pools, 16 seats (today every bout is two Pool-mates)', () => {
    expect(place(poolsOf(4, 4, 4, 4), 16, singleElimBracket(16).slots)).toEqual(
      seeds(
        ...['P1a', 'P2a', 'P3a', 'P4a', 'P3b', 'P4b', 'P1b', 'P2b'],
        ...['P1c', 'P2c', 'P3c', 'P4c', 'P3d', 'P4d', 'P1d', 'P2d'],
      ),
    );
  });

  it('E9: 5 Pools, 8 seats: the order as it is', () => {
    const pools = poolsOf(2, 2, 2, 2, 2);
    const placed = place(pools, 8, singleElimBracket(8).slots);
    expect(placed).toEqual(seeds('P1a', 'P2a', 'P3a', 'P4a', 'P5a', 'P5b', 'P4b', 'P3b'));
    expect(placed).toEqual(buildCrossPoolSnakeRanking(pools).slice(0, 8));
  });

  it('E10: 5 Pools, 16 seats: the order as it is', () => {
    const pools = poolsOf(4, 4, 4, 4, 4);
    const placed = place(pools, 16, singleElimBracket(16).slots);
    expect(placed).toEqual(
      seeds(
        ...['P1a', 'P2a', 'P3a', 'P4a', 'P5a', 'P5b', 'P4b', 'P3b'],
        ...['P2b', 'P1b', 'P1c', 'P2c', 'P3c', 'P4c', 'P5c', 'P5d'],
      ),
    );
    expect(placed).toEqual(buildCrossPoolSnakeRanking(pools).slice(0, 16));
  });

  it('E11: a play-in of 6 from 2 Pools of 3: R0P1 P1b–P2c, R0P2 P2b–P1c', () => {
    expect(place(poolsOf(3, 3), 6, singleElimBracket(6).slots)).toEqual(
      seeds('P1a', 'P2a', 'P1b', 'P2b', 'P1c', 'P2c'),
    );
  });

  it('E12: a play-in of 10 from 2 Pools of 5: R0P1 P2d–P1e, R0P2 P1d–P2e', () => {
    expect(place(poolsOf(5, 5), 10, singleElimBracket(10).slots)).toEqual(
      seeds('P1a', 'P2a', 'P1b', 'P2b', 'P1c', 'P2c', 'P2d', 'P1d', 'P2e', 'P1e'),
    );
  });

  it('E13: a legacy bracket of 8 for 6 from 2 Pools of 3: P2b–P1c, P1b–P2c', () => {
    const slots = singleElimBracket(6, { bracketSize: 8 }).slots;
    expect(place(poolsOf(3, 3), 6, slots)).toEqual(seeds('P1a', 'P2a', 'P1b', 'P2b', 'P1c', 'P2c'));
  });

  it('E14: one Pool holds 3 of 4 seats: Dan–Fanny, Ben–Eve (the repair swaps place 1)', () => {
    const pools: PoolRanking[] = [
      { poolId: 'P1', rows: [{ rank: 1, entrantId: 'Ben' }] },
      {
        poolId: 'P2',
        rows: [
          { rank: 1, entrantId: 'Dan' },
          { rank: 2, entrantId: 'Eve' },
          { rank: 3, entrantId: 'Fanny' },
        ],
      },
    ];
    const seated = new Set(['Ben', 'Dan', 'Eve', 'Fanny']);
    expect(placed(pools, seated, singleElimBracket(4).slots)).toEqual(
      seeds('Dan', 'Ben', 'Eve', 'Fanny'),
    );
  });

  it('E15: the repair swaps inside an earlier place: P2a–P1b, P1a–P3a', () => {
    // The greedy gives P1a 1, P2a 2, P3a 3, P1b 4: P1a–P1b. Swapping seeds 1
    // and 2 (both place 1) is the first swap that lowers the score.
    expect(place(poolsOf(2, 1, 1), 4, singleElimBracket(4).slots)).toEqual(
      seeds('P2a', 'P1a', 'P3a', 'P1b'),
    );
  });

  it('E16: a pair only a move across places would avoid stays (ruling 1396)', () => {
    // Pool 1 of 4, Pool 2 of 2, 8 for 6: P1b–P1d at 3 v 6. Giving P1b, a Pool's
    // second, P2a's bye would avoid it; the Pool places are kept.
    const slots = singleElimBracket(6, { bracketSize: 8 }).slots;
    expect(place(poolsOf(4, 2), 6, slots)).toEqual(seeds('P1a', 'P2a', 'P1b', 'P2b', 'P1c', 'P1d'));
  });
});

describe('placePoolQualifiers: who it places', () => {
  it('places the seated only, and counts places among them (a Pool winner left out moves her Pool-mates up)', () => {
    // P1a is not seated, so P1b is Pool 1's place 1 and P1c its place 2.
    const pools = poolsOf(3, 2);
    const seated = new Set(['P1b', 'P1c', 'P2a', 'P2b']);
    expect(placed(pools, seated, singleElimBracket(4).slots)).toEqual(
      seeds('P1b', 'P2a', 'P1c', 'P2b'),
    );
  });

  it('reads the places from the ranks, not from the order the rows come in', () => {
    const pools: PoolRanking[] = [
      {
        poolId: 'P1',
        rows: [
          { rank: 2, entrantId: 'P1b' },
          { rank: 1, entrantId: 'P1a' },
        ],
      },
      ...poolsOf(0, 2).slice(1),
    ];
    const seated = new Set(['P1a', 'P1b', 'P2a', 'P2b']);
    expect(placed(pools, seated, singleElimBracket(4).slots)).toEqual(
      seeds('P1a', 'P2a', 'P1b', 'P2b'),
    );
  });

  it('does not place a seated id that is in no Pool (`seated` is a subset of the rows)', () => {
    const slots = singleElimBracket(4).slots;
    const four = new Set(['P1a', 'P1b', 'P2a', 'P2b']);
    expect(placed(poolsOf(2, 2), new Set([...four, 'Zoe']), slots)).toEqual(
      placed(poolsOf(2, 2), four, slots),
    );
  });

  it('places nobody when nobody is seated', () => {
    expect(placed(poolsOf(2, 2), new Set(), singleElimBracket(4).slots)).toEqual([]);
  });
});

describe('buildCrossPoolSnakeRanking over every place', () => {
  it('takes every place of every Pool, the longest Pool last, ranks dense', () => {
    expect(buildCrossPoolSnakeRanking(poolsOf(3, 1, 2))).toEqual(
      seeds('P1a', 'P2a', 'P3a', 'P3b', 'P1b', 'P1c'),
    );
  });

  it('is empty with no Pool', () => {
    expect(buildCrossPoolSnakeRanking([])).toEqual([]);
  });

  it('reads a place as the n-th row by rank: a tie or a gap in the ranks loses no row', () => {
    const tied: PoolRanking = {
      poolId: 'P1',
      rows: [
        { rank: 3, entrantId: 'P1d' },
        { rank: 1, entrantId: 'P1a' },
        { rank: 1, entrantId: 'P1b' },
      ],
    };
    expect(buildCrossPoolSnakeRanking([tied, ...poolsOf(0, 3).slice(1)])).toEqual(
      seeds('P1a', 'P2a', 'P2b', 'P1b', 'P1d', 'P2c'),
    );
  });
});

describe('placePoolQualifiers: the exact search', () => {
  // Pools of 1, 2 and 3 in a bracket of 6: the greedy choice and one swap at a time leave a Pool
  // second in her winner's half, (0, 1, 1); only a three-way move inside place 1 reaches
  // (0, 0, 1), and no order clears the last play-in Pool-mate without a half.
  const pools = poolsOf(1, 2, 3);
  const slots = singleElimBracket(6).slots;

  it('finds the lowest score over every order inside each place', () => {
    expect(place(pools, 6, slots)).toEqual(seeds('P1a', 'P3a', 'P2a', 'P3b', 'P2b', 'P3c'));
  });

  it('out of budget, keeps the best found and says it was not exhaustive', () => {
    const placement = placePoolQualifiers(pools, firstOf(pools, 6), layoutOf(slots), 1);
    // The repair's answer, (0, 1, 1): the one node the budget let the search make was no better.
    expect(placement).toEqual({
      seeds: seeds('P3a', 'P2a', 'P1a', 'P3b', 'P2b', 'P3c'),
      exhaustive: false,
    });
  });
});
