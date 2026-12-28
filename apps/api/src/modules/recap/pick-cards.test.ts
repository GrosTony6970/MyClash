/** Which four cards are shown, and the best of several places and wins (rulings 1908, 1915, 1916). */
import { describe, expect, it } from 'vitest';
import type { RecapCard, RecapPlace } from '@myclash/types/recap';
import { bestWinOf, pickCards, placesCard, type RecapCards, type WinCandidate } from './pick-cards';

const KINDS = [
  'places',
  'bestWin',
  'crew',
  'taught',
  'workshops',
  'teammates',
  'winsInARow',
  'points',
  'peopleMet',
  'timeAtPiste',
  'medalBouts',
  'thankYou',
  'practice',
] as const satisfies RecapCard['kind'][];

const cardsOf = (kinds: readonly RecapCard['kind'][]): RecapCards =>
  // Given in the other order: the order shown is the table's, not the one they were made in.
  Object.fromEntries([...kinds].reverse().map((kind) => [kind, { kind }]));
const picked = (kinds: readonly RecapCard['kind'][]) =>
  pickCards(cardsOf(kinds)).map(({ kind }) => kind);

describe('pickCards', () => {
  it('of a person who did everything: the first four of the table', () => {
    expect(picked(KINDS)).toEqual(['places', 'bestWin', 'crew', 'taught']);
  });

  it('goes on down the table, and the best number is one card', () => {
    expect(picked(KINDS.slice(4))).toEqual(['workshops', 'teammates', 'winsInARow', 'peopleMet']);
    expect(picked(KINDS.slice(7))).toEqual(['points', 'peopleMet', 'timeAtPiste', 'medalBouts']);
    expect(picked(KINDS.slice(9))).toEqual(['timeAtPiste', 'medalBouts', 'thankYou', 'practice']);
  });

  it('shows what there is', () => {
    expect(picked(['peopleMet', 'places'])).toEqual(['places', 'peopleMet']);
    expect(picked([])).toEqual([]);
  });
});

const at = (tournament: string, place: number | null, of: number | null, depth = -1) => ({
  depth,
  place: { tournament, weapon: null, team: null, place, of, reached: null } satisfies RecapPlace,
});
const shown = (...candidates: ReturnType<typeof at>[]) => {
  const card = placesCard(candidates);
  return card && [card.best, ...card.others].map(({ tournament }) => tournament);
};

describe('placesCard', () => {
  it('the better place is the large one, the others follow', () => {
    expect(shown(at('Longsword', 12, 42), at('Rapier', 30, 31), at('Sabre', 3, 9))).toEqual([
      'Sabre',
      'Longsword',
      'Rapier',
    ]);
  });

  it('of two equal places, the one among more entrants', () => {
    expect(shown(at('Sabre', 5, 9), at('Longsword', 5, 42))).toEqual(['Longsword', 'Sabre']);
  });

  it('a Tournament with no place comes after, the one gone furthest in first', () => {
    const undecided = [at('Rapier', null, null, -1), at('Sabre', null, null, 2)];
    expect(shown(...undecided, at('Longsword', 42, 42))).toEqual(['Longsword', 'Sabre', 'Rapier']);
  });

  it('no place, no card', () => expect(placesCard([])).toBeUndefined());
});

const win = (depth: number, hers: number, other: number, hour = '09'): WinCandidate => ({
  depth,
  card: {
    kind: 'bestWin',
    weapon: null,
    team: null,
    hers,
    other,
    stage: null,
    at: `2026-12-26T${hour}:00:00Z`,
    line: null,
  },
});

describe('bestWinOf', () => {
  it('the furthest bracket round, whatever the margin', () => {
    const [pool, playIn, semi] = [win(-1, 7, 0), win(0, 7, 1), win(2, 5, 4)];
    expect(bestWinOf([pool, semi, playIn])).toBe(semi);
    expect(bestWinOf([pool, playIn])).toBe(playIn);
  });

  it('with none in a bracket, the largest margin, and of two equal ones the later', () => {
    const [small, early, late] = [win(-1, 5, 4, '12'), win(-1, 7, 2), win(-1, 5, 0, '11')];
    expect(bestWinOf([late, small, early])).toBe(late);
    expect(bestWinOf([early, late, small])).toBe(late);
  });

  it('of two wins as far in two brackets, the later, whatever the margin', () => {
    const [early, late] = [win(2, 7, 0), win(2, 5, 4, '11')];
    expect(bestWinOf([late, early])).toBe(late);
    expect(bestWinOf([early, late])).toBe(late);
  });

  it('no win, no card', () => expect(bestWinOf([])).toBeUndefined());
});
