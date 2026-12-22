import { describe, expect, it } from 'vitest';
import { fuzzyMatch, normalizeForSearch } from './fuzzy-match';

describe('normalizeForSearch: the one search fold', () => {
  it('drops accents and case', () => {
    expect(normalizeForSearch('Élodie LYÓN')).toBe('elodie lyon');
  });

  it('spells out œ, æ, ø, ł and ß, which have no accent to drop', () => {
    expect(normalizeForSearch('Cœur Kjær Søren Łukasz Strauß')).toBe(
      'coeur kjaer soren lukasz strauss',
    );
    expect(normalizeForSearch('ŒUVRE ØSTER ŁÓDŹ')).toBe('oeuvre oster lodz');
  });
});

describe('fuzzyMatch', () => {
  it('finds a name typed without its letters', () => {
    expect(fuzzyMatch('soren', 'Søren Kjær')).toBe(true);
    expect(fuzzyMatch('lukasz', 'Łukasz Nowak')).toBe(true);
    expect(fuzzyMatch('strauss', 'Anna Strauß')).toBe(true);
    expect(fuzzyMatch('coeur', 'Club Cœur de Lion')).toBe(true);
    expect(fuzzyMatch('kjaer', 'Søren Kjær')).toBe(true);
  });

  it('finds a name typed with its letters, in any order of words', () => {
    expect(fuzzyMatch('Strauß anna', 'Anna Strauss')).toBe(true);
  });

  it('ignores a space typed before or after the words', () => {
    expect(fuzzyMatch(' lyon ', 'AMHE Lyon')).toBe(true);
  });

  it('needs every word', () => {
    expect(fuzzyMatch('lyon paris', 'AMHE Lyon')).toBe(false);
  });

  it('an empty search matches everything', () => {
    expect(fuzzyMatch('   ', 'anything')).toBe(true);
  });
});
