import { describe, expect, it } from 'vitest';
import { medalCountOf } from './medal-count';

/** A Fighter's medals: the podium places on MyClash and the medals written on the profile (ruling 1826). */

const places = (...all: Array<number | null>) => all.map((place) => ({ place }));
const ranks = (...all: number[]) => all.map((rank) => ({ rank }));

describe('medalCountOf', () => {
  it('counts the places 1 to 3, and neither a fourth place nor one that is not decided', () => {
    expect(medalCountOf(places(1, 2, 3, 4, null), [])).toEqual({ gold: 1, silver: 1, bronze: 1 });
  });

  it('counts the ranks 1 to 3 written on the profile, and not a fifth', () => {
    expect(medalCountOf([], ranks(1, 2, 3, 5))).toEqual({ gold: 1, silver: 1, bronze: 1 });
  });

  it('adds the two together, metal by metal', () => {
    expect(medalCountOf(places(1, 1, 3), ranks(1, 2, 2))).toEqual({
      gold: 3,
      silver: 2,
      bronze: 1,
    });
  });

  it('is zero of each with neither', () => {
    expect(medalCountOf([], [])).toEqual({ gold: 0, silver: 0, bronze: 0 });
  });
});
