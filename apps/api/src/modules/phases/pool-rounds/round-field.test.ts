/**
 * How many Fighters a pool round is planned for, and its Pools' sizes (`round-field.ts`).
 */
import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { DEFAULT_FORMAT, type TournamentFormat } from '@myclash/types/tournament-format';
import type { RoundTiers } from '@myclash/types/tournament-format';
import { plannedTiers, roundSizes } from './round-field';

const format = (...goOn: Array<number | null>): TournamentFormat => ({
  ...DEFAULT_FORMAT,
  poolRounds: (goOn.length + 1) as 2 | 3,
  cuts: goOn.map((n) => ({ goOn: n, by: 'overall' as const, tiers: null })),
  ranking: 'last-round',
});

/** The Fighters a round is planned for, Upper and Lower together. */
const fighters = (f: TournamentFormat, stillIn: number, round: 1 | 2 | 3) => {
  const planned = plannedTiers(f, stillIn, round);
  return planned.upper + planned.lower;
};

describe('plannedTiers, a format without levels', () => {
  it('40 still in, 24 go on: round 2 holds 24; round 3, 12 of them', () => {
    expect(fighters(format(24, 12), 40, 1)).toBe(40);
    expect(fighters(format(24, 12), 40, 2)).toBe(24);
    expect(fighters(format(24, 12), 40, 3)).toBe(12);
    expect(plannedTiers(format(24, 12), 40, 2)).toEqual({ upper: 24, lower: 0 });
  });

  it('everyone goes on: the round before; fewer still in than go on: all of them', () => {
    expect(fighters(format(null, 12), 40, 2)).toBe(40);
    expect(fighters(format(null, 12), 40, 3)).toBe(12);
    expect(fighters(format(24), 20, 2)).toBe(20);
    // Round 3 counts on round 2's number, never more.
    expect(fighters(format(8, 12), 40, 3)).toBe(8);
  });
});

// S2 part 3: 40 still in; after round 1, 16 go Upper.
describe('plannedTiers, a format with levels', () => {
  const cut = (goOn: number | null, tiers: RoundTiers | null = null) => ({
    goOn,
    by: 'overall' as const,
    tiers,
  });
  const withCuts = (...cuts: Array<ReturnType<typeof cut>>): TournamentFormat => ({
    ...DEFAULT_FORMAT,
    poolRounds: (cuts.length + 1) as 2 | 3,
    cuts,
    ranking: 'last-round',
  });

  it('Lower 16: round 2 holds 16 Upper and 16 Lower; Lower empty: the 24 others', () => {
    expect(plannedTiers(withCuts(cut(16, { lower: 16, back: { way: 'places' } })), 40, 2)).toEqual({
      upper: 16,
      lower: 16,
    });
    expect(
      plannedTiers(withCuts(cut(16, { lower: null, back: { way: 'places' } })), 40, 2),
    ).toEqual({
      upper: 16,
      lower: 24,
    });
  });

  it('three rounds, seats 2, then 8 go on: round 3 holds 8, no level', () => {
    const f = withCuts(cut(16, { lower: 16, back: { way: 'seats', seats: 2 } }), cut(8));
    expect(plannedTiers(f, 40, 3)).toEqual({ upper: 8, lower: 0 });
  });

  it('places only: round 3 comes from the Upper level alone', () => {
    const f = withCuts(cut(16, { lower: 16, back: { way: 'places' } }), cut(20));
    expect(plannedTiers(f, 40, 3)).toEqual({ upper: 16, lower: 0 });
  });

  it('levels at both steps: round 3 has its own Upper and Lower', () => {
    const f = withCuts(
      cut(16, { lower: 16, back: { way: 'common' } }),
      cut(8, { lower: null, back: { way: 'places' } }),
    );
    expect(plannedTiers(f, 40, 3)).toEqual({ upper: 8, lower: 24 });
  });

  it('fewer still in than the levels: Upper first, then Lower', () => {
    expect(plannedTiers(withCuts(cut(16, { lower: 16, back: { way: 'places' } })), 20, 2)).toEqual({
      upper: 16,
      lower: 4,
    });
  });
});

describe('roundSizes', () => {
  it('24 in 4 Pools: four of 6; in Pools of about 8: three of 8', () => {
    expect(roundSizes(24, { poolCount: 4 }, 'individual')).toEqual([6, 6, 6, 6]);
    expect(roundSizes(24, {}, 'individual')).toEqual([8, 8, 8]);
    expect(roundSizes(14, { targetSize: 4 }, 'individual')).toEqual([4, 4, 3, 3]);
  });

  it('refuses a Pool of fewer than 2, in the words of the kind', () => {
    expect(() => roundSizes(5, { poolCount: 3 }, 'individual')).toThrow(
      '5 Fighters in 3 Pools leaves a Pool with fewer than 2: no bout.',
    );
    expect(() => roundSizes(1, {}, 'individual')).toThrow(BadRequestException);
    expect(() => roundSizes(5, { poolCount: 3 }, 'team')).toThrow(
      '5 teams in 3 Pools leaves a Pool with fewer than 2: no bout.',
    );
  });
});
