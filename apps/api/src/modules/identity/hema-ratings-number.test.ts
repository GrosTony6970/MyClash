import { describe, expect, it } from 'vitest';
import { storedHemaRatingsId } from './hema-ratings-number';

describe('storedHemaRatingsId', () => {
  it.each([
    [' 0990001 ', '990001'],
    ['990001', '990001'],
    ['0', '0'],
    ['000', '0'],
    // Not a number: left as it was typed.
    ['0hA', '0hA'],
    ['00/x', '00/x'],
    ['  ', null],
    [null, null],
    [undefined, null],
  ])('%j is stored as %j', (typed, stored) => {
    expect(storedHemaRatingsId(typed)).toBe(stored);
  });

  // A roster row's number has no length limit. A pattern that tries every zero again reads this
  // text for minutes, and the API answers nobody meanwhile.
  it('reads a very long text at once', () => {
    const typed = `${'0'.repeat(300_000)}x`;
    const start = performance.now();
    expect(storedHemaRatingsId(typed)).toBe(typed);
    expect(performance.now() - start).toBeLessThan(1000);
  });
});
