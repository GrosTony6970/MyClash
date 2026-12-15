/**
 * Generate Pools draws the same Pools as before the round costs (S2 part 2, Task 9): five fixtures
 * of `localSearch`, snapshotted on the code of before. With no cost of a met pair or a row, the
 * search draws the same numbers and keeps the same swaps.
 */
import { describe, expect, it } from 'vitest';
import { localSearch, type PoolAssignmentSettings } from './local-search';
import { snakeSeed, type Fighter } from './snake-seeding';

function fighters(count: number, clubCount: number): Fighter[] {
  return Array.from({ length: count }, (_, i) => ({
    entrantId: `reg-${i + 1}`,
    clubId: `club-${((i * 7) % clubCount) + 1}`,
    skillRating: i % 3 === 0 ? null : count - i,
    seed: i + 1,
  }));
}

const SETTINGS: PoolAssignmentSettings = {
  enforceSchoolSeparation: true,
  schoolSeparationStrictness: 'soft',
  enforceSkillBalance: true,
};

/** Each Pool's Fighters, by their number, one Pool a line. */
function pools(count: number, clubs: number, poolCount: number, seed: number): string {
  const field = fighters(count, clubs);
  const drawn = localSearch(
    snakeSeed(field, poolCount),
    field,
    poolCount,
    SETTINGS,
    undefined,
    seed,
  );
  return Array.from({ length: poolCount }, (_, p) =>
    drawn
      .filter((a) => a.poolIndex === p)
      .map((a) => a.entrantId.replace('reg-', ''))
      .join(','),
  ).join(' | ');
}

describe('localSearch, as before the round costs', () => {
  it('24 Fighters of 6 clubs in 3 Pools', () => {
    expect(pools(24, 6, 3, 42)).toMatchInlineSnapshot(
      `"3,11,15,18,20,4,7,22 | 2,6,12,21,23,1,10,19 | 5,8,9,14,17,24,13,16"`,
    );
  });
  it('32 Fighters of 8 clubs in 4 Pools', () => {
    expect(pools(32, 8, 4, 7)).toMatchInlineSnapshot(
      `"5,12,14,15,24,26,27,22 | 8,9,23,30,4,10,13,19 | 3,17,18,21,29,16,25,28 | 2,6,11,20,32,1,7,31"`,
    );
  });
  it('16 Fighters of 4 clubs in 4 Pools', () => {
    expect(pools(16, 4, 4, 42)).toMatchInlineSnapshot(
      `"5,11,10,16 | 2,15,1,4 | 3,9,12,7 | 6,8,14,13"`,
    );
  });
  it('40 Fighters of 10 clubs in 5 Pools', () => {
    expect(pools(40, 10, 5, 1234)).toMatchInlineSnapshot(
      `"8,20,21,23,26,4,7,13 | 5,14,18,29,33,10,16,31 | 6,11,15,27,38,39,22,34 | 2,12,30,36,1,19,25,37 | 3,9,17,24,32,35,28,40"`,
    );
  });
  it('13 Fighters of 3 clubs in 2 Pools', () => {
    expect(pools(13, 3, 2, 99)).toMatchInlineSnapshot(`"2,6,8,12,1,10,13 | 3,5,9,11,4,7"`);
  });
});
