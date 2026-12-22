import { describe, expect, it } from 'vitest';
import { formatCountryName, getCountryOptions, PINNED_COUNTRIES } from './countries';

describe('getCountryOptions', () => {
  it('pins France at the very top in EN', () => {
    const opts = getCountryOptions('en');
    expect(opts[0]?.code).toBe('FR');
    expect(opts[0]?.pinned).toBe(true);
    expect(opts[0]?.name).toBe('France');
  });

  it('pins France at the very top in FR', () => {
    const opts = getCountryOptions('fr');
    expect(opts[0]?.code).toBe('FR');
    expect(opts[0]?.name).toBe('France');
  });

  it("doesn't duplicate the pinned country in the alphabetised tail", () => {
    const opts = getCountryOptions('en');
    const fr = opts.filter((o) => o.code === 'FR');
    expect(fr).toHaveLength(1);
  });

  it('sorts the non-pinned tail alphabetically by localised name', () => {
    const opts = getCountryOptions('en').filter((o) => !o.pinned);
    const names = opts.map((o) => o.name);
    const sorted = [...names].sort((a, b) => a.localeCompare(b, 'en'));
    expect(names).toEqual(sorted);
  });

  it('renders Germany localised per locale', () => {
    expect(getCountryOptions('en').find((o) => o.code === 'DE')?.name).toBe('Germany');
    expect(getCountryOptions('fr').find((o) => o.code === 'DE')?.name).toBe('Allemagne');
  });

  it('includes the pinned countries set', () => {
    const opts = getCountryOptions('en');
    for (const code of PINNED_COUNTRIES) {
      expect(opts.find((o) => o.code === code)).toBeDefined();
    }
  });
});

describe('formatCountryName never throws', () => {
  // Intl.DisplayNames.of() throws a RangeError on a malformed code. A Fighter could save `F`, and
  // every page that showed them then threw (old-code review finding G2).
  it('answers the code itself for a code that is not two letters of a country', () => {
    for (const code of ['F', 'FRA', '1!', 'ZZ', 'é1']) {
      expect(formatCountryName(code, 'en'), code).toBe(code);
    }
  });

  it('reads a lower-case code as the country', () => {
    expect(formatCountryName('fr', 'en')).toBe('France');
  });
});

describe('formatCountryName', () => {
  it('returns null for null / undefined / empty input', () => {
    expect(formatCountryName(null, 'en')).toBeNull();
    expect(formatCountryName(undefined, 'en')).toBeNull();
    expect(formatCountryName('', 'en')).toBeNull();
  });

  it('returns the localised name for a valid code', () => {
    expect(formatCountryName('FR', 'en')).toBe('France');
    expect(formatCountryName('DE', 'fr')).toBe('Allemagne');
  });
});
