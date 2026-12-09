import { describe, expect, it } from 'vitest';
import { genderCategoryOf } from './gender-category';

/**
 * The spellings of a gender, read exact after trim and lower case (Call 48). Story: Marc's old
 * CSV says "male open". The old export read it by a prefix and wrote `M`; the new reader says it
 * is not understood, and the import refuses the row (ruling 1323).
 */
describe('genderCategoryOf', () => {
  it.each(['F', 'f', ' Femme ', 'FÉMININ', 'W', 'Dames', '\tF', 'F\n', '\u00a0F\u202f'])(
    'reads %j as woman',
    (text) => {
      expect(genderCategoryOf(text)).toBe('woman');
    },
  );

  it.each(['H', 'm', 'Male', 'hommes'])('reads %j as man', (text) => {
    expect(genderCategoryOf(text)).toBe('man');
  });

  it.each(['autre', 'X', 'non-binary'])('reads %j as other', (text) => {
    expect(genderCategoryOf(text)).toBe('other');
  });

  it.each(['Mixed', 'male open', 'Open', ''])('does not understand %j', (text) => {
    expect(genderCategoryOf(text)).toBeNull();
  });

  it('reads each of the three values as itself', () => {
    expect(['woman', 'man', 'other'].map(genderCategoryOf)).toEqual(['woman', 'man', 'other']);
  });
});
