import { describe, expect, it } from 'vitest';
import { comparePoolBouts, poolBoutNumber } from './pool-bout-order';

describe('poolBoutNumber', () => {
  it('reads the number after M, as a number', () => {
    expect(poolBoutNumber('L1-P2-M03')).toBe(3);
    expect(poolBoutNumber('LS-P2-M10')).toBe(10);
    expect(poolBoutNumber('M7')).toBe(7);
  });

  it('a bracket slot, a code with no M number, or no label: none', () => {
    expect(poolBoutNumber('10')).toBeNull();
    expect(poolBoutNumber('LS-P2')).toBeNull();
    expect(poolBoutNumber('LS-QF')).toBeNull();
    expect(poolBoutNumber(null)).toBeNull();
    expect(poolBoutNumber('')).toBeNull();
  });
});

describe('comparePoolBouts', () => {
  const sorted = (labels: Array<string | null>) => [...labels].sort(comparePoolBouts);

  it('M2 before M10, the bout with no number last', () => {
    expect(sorted(['L1-P1-M10', null, 'L1-P1-M2', 'LS-P1', 'L1-P1-M1'])).toEqual([
      'L1-P1-M1',
      'L1-P1-M2',
      'L1-P1-M10',
      // Neither has a number: by their text, the empty one first.
      null,
      'LS-P1',
    ]);
  });

  it('two bouts without a number: by their text, digits as numbers', () => {
    expect(sorted(['10', '2'])).toEqual(['2', '10']);
  });
});
