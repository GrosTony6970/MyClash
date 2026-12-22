import { describe, it, expect } from 'vitest';
import { matchesQuery, type FilterableMatch } from './pool-matches-filter';

const row: FilterableMatch = {
  roundCode: 'LSW-P1-M2',
  redFighterName: 'Thibaut Adroitelame',
  blueFighterName: 'Anatole Gardefine',
  redClubAbbrev: 'Compagnie des Lames Fictives',
  blueClubAbbrev: 'Lyon AMHE',
  status: 'completed',
  liceName: 'Lice 1',
};

describe('matchesQuery', () => {
  it('keeps every row for an empty / whitespace query', () => {
    expect(matchesQuery(row, '')).toBe(true);
    expect(matchesQuery(row, '   ')).toBe(true);
  });

  it('matches a fighter name case-insensitively', () => {
    expect(matchesQuery(row, 'adroitelame')).toBe(true);
    expect(matchesQuery(row, 'GARDEFINE')).toBe(true);
  });

  it('matches the round code, status, lice, and club', () => {
    expect(matchesQuery(row, 'm2')).toBe(true);
    expect(matchesQuery(row, 'completed')).toBe(true);
    expect(matchesQuery(row, 'lice 1')).toBe(true);
    expect(matchesQuery(row, 'lyon')).toBe(true);
  });

  it('folds accents so an unaccented query matches an accented name', () => {
    const accented: FilterableMatch = { ...row, redFighterName: 'Rémi Arquefer' };
    expect(matchesQuery(accented, 'remi')).toBe(true);
  });

  it('finds Łukasz typed as "lukasz" (the shared search fold)', () => {
    const polish: FilterableMatch = { ...row, blueFighterName: 'Łukasz Nowak' };
    expect(matchesQuery(polish, 'lukasz')).toBe(true);
  });

  it('returns false when nothing matches', () => {
    expect(matchesQuery(row, 'zzz')).toBe(false);
  });
});
