import { describe, expect, it } from 'vitest';
import { singleElimBracket } from '../scheduling/single-elim';
import {
  buildCrossPoolSnakeRanking,
  placePoolQualifiers,
  seedLayoutOf,
  type PoolRanking,
  type SeedLayout,
} from './bracket-r1-seeding';

// Ruling 1399: after "no Pool-mates in round 1" and "a Pool's two best in
// opposite halves", the placement also keeps a direct seed's possible play-in
// opponents (the two seeds of the round-0 bout that feeds her) out of her Pool.
// A third, lowest-weight term, still only by orders inside the Pool places
// (ruling 1396). E11 and E12 (`bracket-r1-placement.test.ts`) keep their
// play-in Pool-mates: there the first two terms leave no other order.

function layoutOf(seats: number): SeedLayout {
  return seedLayoutOf(
    singleElimBracket(seats).slots.map((s) => ({
      round: s.round,
      position: s.position,
      sourceARef: s.homeSource,
      sourceBRef: s.awaySource,
    })),
  );
}

/** Pools of the given sizes; Pool k's place x is `Pk` + the x-th letter. */
function poolsOf(...sizes: number[]): PoolRanking[] {
  return sizes.map((size, k) => ({
    poolId: `P${k + 1}`,
    rows: Array.from({ length: size }, (_, i) => ({
      rank: i + 1,
      entrantId: `P${k + 1}${'abcdefgh'[i]}`,
    })),
  }));
}

/** A bracket of 10's play-ins: seed 1 meets the winner of 8 v 9, seed 2 of 7 v 10. */
const PLAY_INS_OF_10 = new Map([
  [1, [8, 9]],
  [2, [7, 10]],
]);

/** The direct seeds' play-in opponents of their own Pool, as "seed: id". */
function playInMates(order: string[]): string[] {
  const poolOf = (seed: number) => order[seed - 1]!.slice(0, 2);
  return [...PLAY_INS_OF_10].flatMap(([seed, feeders]) =>
    feeders.filter((f) => poolOf(f) === poolOf(seed)).map((f) => `${seed}: ${order[f - 1]}`),
  );
}

describe('placePoolQualifiers: a direct seed’s play-in opponents (ruling 1399)', () => {
  it('Pools of 4, 3 and 3 in a bracket of 10: no direct seed meets a Pool-mate from her play-in', () => {
    const pools = poolsOf(4, 3, 3);
    const seated = new Set(buildCrossPoolSnakeRanking(pools).map((row) => row.entrantId));
    const placement = placePoolQualifiers(pools, seated, layoutOf(10));
    const order = placement.seeds.map((row) => row.entrantId);
    // Base: the order as it is, (0, 0) at once: seed 1 P1a meets the winner of P1c v P3c, seed 2
    // P2a the winner of P2c v P1d. The order below has no pair and no half either: P3a takes seed
    // 1 and meets P1c v P2c, P2a meets P3c v P1d. Only places 1, 2 and 3 are reordered.
    expect(playInMates(order)).toEqual([]);
    expect(order).toEqual([
      ...['P3a', 'P2a', 'P1a', 'P2b', 'P1b', 'P3b'],
      ...['P3c', 'P2c', 'P1c', 'P1d'],
    ]);
    expect(placement.exhaustive).toBe(true);
  });
});
