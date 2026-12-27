import type { PresentedFighter } from '@myclash/types/presentation';
import { describe, expect, it } from 'vitest';
import { comparisonLinesOf, soloNumbersOf } from './presentation-lines';

type Numbers = Pick<PresentedFighter, 'boutsWon' | 'hemaRank' | 'medals' | 'winRate'>;
const ANNA: Numbers = { boutsWon: { won: 7, fought: 8 }, hemaRank: 112, medals: 5, winRate: 68 };
const CHLOE: Numbers = { boutsWon: { won: 8, fought: 8 }, hemaRank: 164, medals: 3, winRate: 61 };

describe('comparisonLinesOf', () => {
  it('sets the four numbers face to face, in their order', () => {
    expect(comparisonLinesOf(ANNA, CHLOE)).toEqual([
      { key: 'boutsWon', red: '7 / 8', blue: '8 / 8' },
      { key: 'hemaRank', red: '#112', blue: '#164' },
      { key: 'medals', red: '5', blue: '3' },
      { key: 'winRate', red: '68%', blue: '61%' },
    ]);
  });

  // Ruling 1833: a dash beside a name reads as a fault of the Fighter.
  it('leaves out a line that has no value on one of the sides', () => {
    const keys = (red: Numbers, blue: Numbers) =>
      comparisonLinesOf(red, blue).map((line) => line.key);

    expect(keys(ANNA, { medals: 3 })).toEqual(['medals']);
    expect(keys({ boutsWon: { won: 0, fought: 2 }, winRate: 50 }, CHLOE)).toEqual([
      'boutsWon',
      'winRate',
    ]);
    expect(keys(ANNA, {})).toEqual([]);
  });

  it('keeps a number that is 0: it exists', () => {
    const none: Numbers = { boutsWon: { won: 0, fought: 3 }, winRate: 0 };
    expect(comparisonLinesOf(none, CHLOE)).toEqual([
      { key: 'boutsWon', red: '0 / 3', blue: '8 / 8' },
      { key: 'winRate', red: '0%', blue: '61%' },
    ]);
  });
});

describe('soloNumbersOf', () => {
  it('is the numbers that exist, in the same order', () => {
    expect(soloNumbersOf(ANNA)).toEqual([
      { key: 'boutsWon', value: '7 / 8' },
      { key: 'hemaRank', value: '#112' },
      { key: 'medals', value: '5' },
      { key: 'winRate', value: '68%' },
    ]);
    expect(soloNumbersOf({ medals: 1 })).toEqual([{ key: 'medals', value: '1' }]);
    expect(soloNumbersOf({})).toEqual([]);
  });
});
