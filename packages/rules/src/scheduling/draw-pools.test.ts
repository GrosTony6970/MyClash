import { describe, expect, it } from 'vitest';
import { drawPools } from './draw-pools';
import { buildCostReport, type PoolAssignmentSettings } from './local-search';
import type { Fighter } from './snake-seeding';

/**
 * Four Pools for 24 Fighters of six clubs, with both switches on. A draw with one Fighter of each
 * club at most in a Pool exists, and MyClash put club-mates together: a gap of 20 rating points
 * between two Pools weighed as much as they did, and the search stopped after 50 tries.
 */
const BOTH: PoolAssignmentSettings = {
  enforceSchoolSeparation: true,
  schoolSeparationStrictness: 'soft',
  enforceSkillBalance: true,
};

function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 48271) % 2147483647;
    return state / 2147483647;
  };
}

/** `count` Fighters of `clubs` clubs (0: no club), rated 1300 to 1900, one in five not rated. */
function field(count: number, clubs: number, next: () => number): Fighter[] {
  return Array.from({ length: count }, (_, i) => {
    const club = Math.floor(next() * (clubs + 1));
    return {
      entrantId: `f${i}`,
      clubId: club === 0 ? null : `c${club}`,
      skillRating: next() < 0.2 ? null : Math.round(1300 + next() * 600),
      seed: i + 1,
    };
  });
}

/** The fewest pairs of one club that Pools can hold: each club spread within one. */
function fewestPairs(fighters: readonly Fighter[], poolCount: number): number {
  const sizes = new Map<string, number>();
  for (const { clubId } of fighters) {
    if (clubId !== null) sizes.set(clubId, (sizes.get(clubId) ?? 0) + 1);
  }
  return [...sizes.values()].reduce((sum, size) => {
    const each = Math.floor(size / poolCount);
    const longer = size % poolCount;
    return (
      sum + longer * ((each + 1) * each * 0.5) + (poolCount - longer) * (each * (each - 1) * 0.5)
    );
  }, 0);
}

const pairsIn = (fighters: Fighter[], poolCount: number, seed: number, settings = BOTH) => {
  const drawn = drawPools(fighters, poolCount, settings, seed);
  expect(new Set(drawn.map((a) => a.entrantId)).size).toBe(fighters.length);
  const report = buildCostReport(drawn, fighters, poolCount, settings);
  return report.sameClubPairsPerPool.reduce((sum, pool) => sum + pool.count, 0);
};

describe('drawPools: clubs first', () => {
  it('holds the fewest club pairs any draw can, whatever the ratings', () => {
    const next = random(12);
    for (let run = 1; run <= 400; run += 1) {
      const count = 4 + Math.floor(next() * 45);
      const poolCount = 1 + Math.floor(next() * Math.floor(count / 2));
      const fighters = field(count, 1 + Math.floor(next() * 9), next);
      expect(pairsIn(fighters, poolCount, run), `run ${run}: ${count} in ${poolCount}`).toBe(
        fewestPairs(fighters, poolCount),
      );
    }
  });

  // Rated 1600, 1550, 1450 and 1400, the first and the last of one club: together they made the
  // Pools equal, and together they stayed.
  it('parts two club-mates at the price of an equal pair of Pools', () => {
    const four = [1600, 1550, 1450, 1400].map((skillRating, i) => ({
      entrantId: `f${i}`,
      clubId: i === 0 || i === 3 ? 'c1' : null,
      skillRating,
      seed: i + 1,
    }));
    expect(pairsIn(four, 2, 42)).toBe(0);
  });

  it('keeps nobody apart with the club switch off', () => {
    const settings = { ...BOTH, enforceSchoolSeparation: false };
    const fighters = Array.from({ length: 8 }, (_, i) => ({
      entrantId: `f${i}`,
      clubId: i % 4 === 0 ? 'c1' : null,
      skillRating: 1500 + i,
      seed: i + 1,
    }));
    expect(drawPools(fighters, 2, settings, 42)).toHaveLength(8);
  });
});

describe('drawPools: then the levels', () => {
  /** The gap between the strongest and the weakest Pool's average rating. */
  const gap = (fighters: Fighter[], poolCount: number, seed: number) => {
    const drawn = drawPools(fighters, poolCount, BOTH, seed);
    const averages = Array.from({ length: poolCount }, (_, p) => {
      const own = drawn.filter((a) => a.poolIndex === p).map((a) => a.entrantId);
      const rated = fighters.filter((f) => own.includes(f.entrantId) && f.skillRating !== null);
      return rated.reduce((sum, f) => sum + f.skillRating!, 0) / rated.length;
    });
    return Math.max(...averages) - Math.min(...averages);
  };

  it('makes the Pools equal within a few points, clubs apart all the same', () => {
    const next = random(5);
    for (let run = 1; run <= 40; run += 1) {
      const fighters = Array.from({ length: 24 }, (_, i) => ({
        entrantId: `f${i}`,
        clubId: `c${i % 6}`,
        skillRating: Math.round(1300 + next() * 600),
        seed: i + 1,
      }));
      expect(pairsIn(fighters, 4, run)).toBe(0);
      expect(gap(fighters, 4, run)).toBeLessThan(30);
    }
  });

  // Half the field is new and has no rating. With the averages alone, a Pool of six known Fighters and
  // one of none were equal.
  it('spreads the rated Fighters evenly', () => {
    const next = random(21);
    for (let run = 1; run <= 60; run += 1) {
      const poolCount = 2 + Math.floor(next() * 5);
      const fighters = field(poolCount * 6, 0, next).map((f, i) =>
        i % 2 ? f : { ...f, skillRating: null },
      );
      const rated = new Set(fighters.filter((f) => f.skillRating !== null).map((f) => f.entrantId));
      const drawn = drawPools(fighters, poolCount, BOTH, run);
      const held = Array.from(
        { length: poolCount },
        (_, p) => drawn.filter((a) => a.poolIndex === p && rated.has(a.entrantId)).length,
      );
      expect(Math.max(...held) - Math.min(...held), held.join()).toBeLessThanOrEqual(1);
    }
  });

  it('draws the same Pools again from the same seed, and others from another', () => {
    const fighters = field(24, 6, random(3));
    expect(drawPools(fighters, 4, BOTH, 7)).toEqual(drawPools(fighters, 4, BOTH, 7));
    expect(drawPools(fighters, 4, BOTH, 8)).not.toEqual(drawPools(fighters, 4, BOTH, 7));
  });

  it('draws a field with nobody rated, and a Pool with nobody rated', () => {
    const none = field(12, 3, random(9)).map((f) => ({ ...f, skillRating: null }));
    expect(pairsIn(none, 3, 1)).toBe(fewestPairs(none, 3));
    const one = none.map((f, i) => ({ ...f, skillRating: i === 0 ? 1700 : null }));
    expect(pairsIn(one, 3, 1)).toBe(fewestPairs(one, 3));
  });
});
