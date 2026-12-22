import { describe, expect, it } from 'vitest';
import { fuzzyMatch } from './league-utils';

describe('fuzzyMatch', () => {
  it('matches when all query chars appear in order', () => {
    expect(fuzzyMatch('fal', 'FAL 2026')).toBe(true);
  });
  it('strips diacritics in both strings', () => {
    expect(fuzzyMatch('hema', 'HÉMA France')).toBe(true);
  });
  it('returns false when a char is missing', () => {
    expect(fuzzyMatch('xyz', 'FAL 2026')).toBe(false);
  });
  it('returns true for empty query', () => {
    expect(fuzzyMatch('', 'anything')).toBe(true);
  });
});
