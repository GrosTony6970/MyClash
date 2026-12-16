/**
 * Whether a drawn round still holds who goes on (`round-agreement.ts`; spec call 5), by level in a
 * round with levels (S2 part 3, Task 8).
 */
import { describe, expect, it } from 'vitest';
import { roundAgreement } from './round-agreement';

const all = (...upper: string[]) => ({ upper, lower: [] as string[] });

describe('roundAgreement', () => {
  it('the same Fighters, in any order: it agrees', () => {
    expect(roundAgreement(all('a', 'b', 'c'), all('c', 'a', 'b'), false)).toEqual({ agrees: true });
  });

  it('a corrected result put Dan in and Cleo out: it says who', () => {
    expect(roundAgreement(all('a', 'b', 'c'), all('a', 'b', 'dan'), false)).toEqual({
      agrees: false,
      shouldBeIn: [{ entrantId: 'dan', tier: null }],
      shouldNotBeIn: [{ entrantId: 'c', tier: null }],
    });
  });

  it('who goes on can no longer be said (the stored pick no longer fits): it does not agree', () => {
    expect(roundAgreement(all('a', 'b'), null, false)).toEqual({
      agrees: false,
      shouldBeIn: [],
      shouldNotBeIn: [],
    });
  });
});

// Ann and Ben were drawn Upper, Cleo Lower.
describe('roundAgreement in a round with levels', () => {
  const DRAWN = { upper: ['ann', 'ben'], lower: ['cleo'] };

  it('same names, same levels: it agrees', () => {
    expect(roundAgreement(DRAWN, { upper: ['ben', 'ann'], lower: ['cleo'] }, true)).toEqual({
      agrees: true,
    });
  });

  it('a corrected result moved Cleo Upper and Ben Lower: it disagrees, and names each level', () => {
    expect(roundAgreement(DRAWN, { upper: ['ann', 'cleo'], lower: ['ben'] }, true)).toEqual({
      agrees: false,
      shouldBeIn: [
        { entrantId: 'cleo', tier: 'upper' },
        { entrantId: 'ben', tier: 'lower' },
      ],
      shouldNotBeIn: [
        { entrantId: 'ben', tier: 'upper' },
        { entrantId: 'cleo', tier: 'lower' },
      ],
    });
  });
});
