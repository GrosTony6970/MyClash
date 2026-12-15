/**
 * How many Fighters a pool round is planned for, and its Pools' sizes (`round-field.ts`).
 */
import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import type { TournamentFormat } from '@myclash/types/tournament-format';
import { plannedFighters, roundSizes } from './round-field';

const format = (...goOn: Array<number | null>): TournamentFormat => ({
  poolRounds: (goOn.length + 1) as 2 | 3,
  cuts: goOn.map((n) => ({ goOn: n, by: 'overall' as const, tiers: null })),
  ranking: 'last-round',
});

describe('plannedFighters', () => {
  it('40 still in, 24 go on: round 2 holds 24; round 3, 12 of them', () => {
    expect(plannedFighters(format(24, 12), 40, 1)).toBe(40);
    expect(plannedFighters(format(24, 12), 40, 2)).toBe(24);
    expect(plannedFighters(format(24, 12), 40, 3)).toBe(12);
  });

  it('everyone goes on: the round before; fewer still in than go on: all of them', () => {
    expect(plannedFighters(format(null, 12), 40, 2)).toBe(40);
    expect(plannedFighters(format(null, 12), 40, 3)).toBe(12);
    expect(plannedFighters(format(24), 20, 2)).toBe(20);
    // Round 3 counts on round 2's number, never more.
    expect(plannedFighters(format(8, 12), 40, 3)).toBe(8);
  });
});

describe('roundSizes', () => {
  it('24 in 4 Pools: four of 6; in Pools of about 8: three of 8', () => {
    expect(roundSizes(24, { poolCount: 4 })).toEqual([6, 6, 6, 6]);
    expect(roundSizes(24, {})).toEqual([8, 8, 8]);
    expect(roundSizes(14, { targetSize: 4 })).toEqual([4, 4, 3, 3]);
  });

  it('refuses a Pool of fewer than 2', () => {
    expect(() => roundSizes(5, { poolCount: 3 })).toThrow(BadRequestException);
    expect(() => roundSizes(1, {})).toThrow(BadRequestException);
  });
});
