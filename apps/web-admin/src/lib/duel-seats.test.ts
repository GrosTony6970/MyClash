import { describe, expect, it } from 'vitest';
import { seatsShort, teamDuelsOf, type TeamDuels } from './duel-seats';

/**
 * "Paris has 3 seats for 4 duels" (slice 6 plan, Q2, B11a). Lyon has 4 seats, Paris 3. The Pools
 * fight 3 duels, the bracket 4, the finals 3: the largest count is the bracket's, so Paris is short
 * one seat and Lyon, with exactly 4, is not.
 */
const duels = (pool: number, bracket: number, finals: number): TeamDuels => ({
  pool: { count: pool, fightAll: true },
  bracket: { count: bracket, fightAll: false },
  finals: { count: finals, fightAll: false },
});
const TEAMS = [
  { name: 'Lyon', size: 4 },
  { name: 'Paris', size: 3 },
];

describe('the teams with fewer seats than duels', () => {
  it('names a team with fewer seats than the largest count of the three phases', () => {
    expect(seatsShort(TEAMS, duels(3, 4, 3))).toEqual([{ team: 'Paris', seats: 3, duels: 4 }]);
  });

  it('names none when every team has a seat for each duel', () => {
    expect(seatsShort(TEAMS, duels(3, 3, 3))).toEqual([]);
  });

  it('names none with no series of duels', () => {
    expect(seatsShort(TEAMS, null)).toEqual([]);
  });
});

describe('a stored series of duels', () => {
  it('is read whole, and as none when a phase or a field is missing or not a whole number', () => {
    const whole = duels(3, 4, 3);
    expect(teamDuelsOf(whole)).toBe(whole);
    expect(teamDuelsOf({ ...whole, finals: undefined })).toBeNull();
    expect(teamDuelsOf({ ...whole, pool: { count: 2.5, fightAll: true } })).toBeNull();
    expect(teamDuelsOf({ ...whole, pool: { count: Number.NaN, fightAll: true } })).toBeNull();
    expect(teamDuelsOf({ ...whole, bracket: { count: 4, fightAll: 'no' } })).toBeNull();
    expect(teamDuelsOf(null)).toBeNull();
  });
});
