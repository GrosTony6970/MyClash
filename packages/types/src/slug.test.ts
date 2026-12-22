import { describe, expect, it } from 'vitest';
import { SLUG_PATTERN, slugCharacters, slugFromName } from './slug';

describe('slugFromName', () => {
  it('keeps an accented letter as its plain letter', () => {
    // Finding E5: the Workshop form made "p-e-longue" of this title.
    expect(slugFromName('Épée longue')).toBe('epee-longue');
  });

  it('spells out the letters that carry no accent mark to drop', () => {
    expect(slugFromName('Cœur de Lion')).toBe('coeur-de-lion');
    expect(slugFromName('Æsir Øresund Łódź Straße')).toBe('aesir-oresund-lodz-strasse');
  });

  it('makes one hyphen of each run of spaces and punctuation, none at either end', () => {
    expect(slugFromName('  --Lyon   Open — 2027 (FR)!--  ')).toBe('lyon-open-2027-fr');
  });

  it('cuts at the cap it is given, and trims a hyphen the cut left at the end', () => {
    expect(slugFromName(`${'a'.repeat(9)} bcd`, 10)).toBe('a'.repeat(9));
    expect(slugFromName('a'.repeat(80), 50)).toHaveLength(50);
  });

  it('gives an empty slug for a name with no letter or digit', () => {
    expect(slugFromName('— !? —')).toBe('');
    expect(slugFromName('')).toBe('');
  });

  it('always gives a slug the pattern takes, or an empty one', () => {
    for (const name of ['Épée longue', 'Cœur', 'Ø', 'a b', '日本']) {
      const slug = slugFromName(name);
      expect(slug === '' || SLUG_PATTERN.test(slug)).toBe(true);
    }
  });
});

describe('slugCharacters', () => {
  it('keeps a hyphen at the end while the organiser is still typing', () => {
    // "sabre-" is "sabre-open" half typed.
    expect(slugCharacters('Sabre ')).toBe('sabre-');
    expect(slugCharacters('épée-')).toBe('epee-');
  });
});

describe('SLUG_PATTERN', () => {
  it('takes lowercase letters a to z, digits and hyphens only', () => {
    expect(SLUG_PATTERN.test('epee-longue-2')).toBe(true);
    expect(SLUG_PATTERN.test('épée')).toBe(false);
    expect(SLUG_PATTERN.test('Epee')).toBe(false);
    expect(SLUG_PATTERN.test('a b')).toBe(false);
    expect(SLUG_PATTERN.test('a/b')).toBe(false);
    expect(SLUG_PATTERN.test('')).toBe(false);
  });
});
