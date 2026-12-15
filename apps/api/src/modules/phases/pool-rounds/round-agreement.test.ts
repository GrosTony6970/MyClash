/**
 * Whether a drawn round still holds who goes on (`round-agreement.ts`; spec call 5).
 */
import { describe, expect, it } from 'vitest';
import { roundAgreement } from './round-agreement';

describe('roundAgreement', () => {
  it('the same Fighters, in any order: it agrees', () => {
    expect(roundAgreement(['a', 'b', 'c'], ['c', 'a', 'b'])).toEqual({ agrees: true });
  });

  it('a corrected result put Dan in and Cleo out: it says who', () => {
    expect(roundAgreement(['a', 'b', 'c'], ['a', 'b', 'dan'])).toEqual({
      agrees: false,
      shouldBeIn: ['dan'],
      shouldNotBeIn: ['c'],
    });
  });

  it('who goes on can no longer be said (the stored pick no longer fits): it does not agree', () => {
    expect(roundAgreement(['a', 'b'], null)).toEqual({
      agrees: false,
      shouldBeIn: [],
      shouldNotBeIn: [],
    });
  });
});
