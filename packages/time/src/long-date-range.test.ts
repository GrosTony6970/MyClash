import { describe, expect, it } from 'vitest';
import { formatLongDateRange } from './index';

describe('formatLongDateRange', () => {
  it.each([
    ['2026-12-12', '2026-12-13', '12–13 December 2026', '12–13 décembre 2026'],
    ['2027-01-30', '2027-02-01', '30 January – 1 February 2027', '30 janvier – 1 février 2027'],
    [
      '2026-12-31',
      '2027-01-01',
      '31 December 2026 – 1 January 2027',
      '31 décembre 2026 – 1 janvier 2027',
    ],
    ['2026-12-12', '2026-12-12', '12 December 2026', '12 décembre 2026'],
  ])('%s to %s says each part once', (start, end, english, french) => {
    expect(formatLongDateRange(start, end, 'en')).toBe(english);
    expect(formatLongDateRange(start, end, 'fr')).toBe(french);
  });

  it('says the one day it knows, and nothing for a day that is none', () => {
    expect(formatLongDateRange('2026-12-12', null, 'en')).toBe('12 December 2026');
    expect(formatLongDateRange(null, '2026-12-13', 'en')).toBe('13 December 2026');
    expect(formatLongDateRange(null, undefined, 'en')).toBe('');
    expect(formatLongDateRange('not-a-day', '2026-13-45', 'en')).toBe('');
  });

  it('never throws on an end before its start: it says the start', () => {
    expect(formatLongDateRange('2026-12-13', '2026-12-12', 'en')).toBe('13 December 2026');
  });
});
