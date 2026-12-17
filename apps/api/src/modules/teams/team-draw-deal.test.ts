import { describe, expect, it } from 'vitest';
import { shuffledWith } from '../phases/team-pool-draw';
import { dealTeams } from './team-draw-deal';

/**
 * Team draw (slice 5): the organiser ticks seven people and draws teams of three. The first of
 * the order is number 1 of Team 1, the second number 1 of Team 2, the third number 2 of Team 2:
 * a snake, so the strongest two are not in one team. The seventh is left over.
 */
describe('dealTeams', () => {
  it('deals the order in a snake, not straight, and leaves the last over', () => {
    expect(dealTeams(['a', 'b', 'c', 'd', 'e', 'f', 'g'], 3)).toEqual({
      teams: [
        ['a', 'd', 'e'],
        ['b', 'c', 'f'],
      ],
      leftOver: ['g'],
    });
  });

  it('deals 18 people into 6 teams of 3, each once, none left over', () => {
    const ids = Array.from({ length: 18 }, (_, i) => `p${i}`);
    const { teams, leftOver } = dealTeams(ids, 3);
    expect(teams).toHaveLength(6);
    expect(teams.every((team) => team.length === 3)).toBe(true);
    expect(teams.flat().sort()).toEqual([...ids].sort());
    expect(leftOver).toEqual([]);
  });

  it('makes no team of 2 people at size 3: both are left over', () => {
    expect(dealTeams(['a', 'b'], 3)).toEqual({ teams: [], leftOver: ['a', 'b'] });
  });

  it.each([0, -1])('makes no team at size %i: everyone is left over', (size) => {
    expect(dealTeams(['a', 'b', 'c'], size)).toEqual({ teams: [], leftOver: ['a', 'b', 'c'] });
  });
});

describe('shuffledWith', () => {
  it('gives one order per seed, keeps every item, and leaves its input alone', () => {
    const items = ['a', 'b', 'c', 'd', 'e', 'f'];
    const once = shuffledWith(items, 7);
    expect(shuffledWith(items, 7)).toEqual(once);
    expect([...once].sort()).toEqual(items);
    expect(once).not.toEqual(items);
    expect(items).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
  });
});
