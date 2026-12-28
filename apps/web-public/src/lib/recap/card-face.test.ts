import { describe, expect, it } from 'vitest';
import type { Locale } from '@myclash/i18n/runtime';
import type { RecapCard } from '@myclash/types/recap';
import { ordinalOf } from './card-face';
import { bestWin, EVERY_CARD, faceOf, facesIn, place, recapOf, stringsOf } from './recap.fixtures';

const coverOf = (over: Parameters<typeof recapOf>[1], locale: Locale = 'en') =>
  facesIn(recapOf([], over), locale)[0]!;

describe('a place as a person says it', () => {
  it.each([
    [1, 'st', 're'],
    [2, 'nd', 'e'],
    [3, 'rd', 'e'],
    [11, 'th', 'e'],
    [12, 'th', 'e'],
    [13, 'th', 'e'],
    [21, 'st', 'e'],
    [22, 'nd', 'e'],
    [101, 'st', 'e'],
    [111, 'th', 'e'],
  ])('%i is %s in English and %s in French', (at, english, french) => {
    expect(ordinalOf(at, 'en')).toEqual({ digits: String(at), suffix: english });
    expect(ordinalOf(at, 'fr')).toEqual({ digits: String(at), suffix: french });
  });
});

describe('every kind of card, in both languages', () => {
  const kinds = Object.keys(EVERY_CARD) as RecapCard['kind'][];
  const cases = (['en', 'fr'] as const).flatMap((locale) =>
    kinds.map((kind) => [locale, kind] as const),
  );

  it.each(cases)('%s: %s has its words, and its alt says each one', (locale, kind) => {
    const face = faceOf(EVERY_CARD[kind], locale);
    expect(face.kicker).not.toBe('');
    expect(face.big).not.toBe('');
    expect(face.sentence).not.toBe('');
    for (const words of stringsOf(face)) {
      expect(words).not.toMatch(/\[[a-z]\w*(?:\.\w+)+\]/);
      expect(words).not.toMatch(/[{}]|undefined|null|NaN/);
      expect(face.alt).not.toContain('..');
      expect(face.alt).toContain(words);
    }
    expect(face.foot).toEqual({ left: ['Léa Fontaine', 'Open des Deux Rives'], right: 'MyClash' });
    expect(face.portrait).toBe(false);
  });
});

describe('the cover', () => {
  it('names the Event with its dates, the person, what she did and the club', () => {
    const [cover, ...others] = facesIn(recapOf([EVERY_CARD.points]));
    expect(others).toHaveLength(1);
    expect(cover).toEqual({
      ground: 'red',
      score: '',
      kicker: 'Open des Deux Rives\n12–13 December 2026',
      big: '',
      suffix: '',
      sentence: 'Léa Fontaine',
      detail: '7 bouts, Longsword',
      rows: [],
      line: null,
      foot: { left: ['Lames du Rhône'], right: 'MyClash' },
      portrait: true,
      alt: 'Open des Deux Rives. 12–13 December 2026. Léa Fontaine. 7 bouts, Longsword. Lames du Rhône. MyClash',
    });
  });

  it('keeps the day the organiser wrote, in New York too', () => {
    const { kicker } = coverOf({
      event: { startDate: '2026-12-12', endDate: '2026-12-12', timezone: 'America/New_York' },
    });
    expect(kicker).toBe('Open des Deux Rives\n12 December 2026');
  });

  it('says nothing of dates and of a club that are not known', () => {
    const cover = coverOf({ event: { startDate: null, endDate: null }, person: { club: null } });
    expect(cover.kicker).toBe('Open des Deux Rives');
    expect(cover.foot.left).toEqual([]);
  });

  it('leaves out what she did not do: a 0 can also mean "not read"', () => {
    const did = { bouts: 0, weapons: [], crewBouts: 34 };
    expect(coverOf({ did }).detail).toBe('34 bouts in the crew');
    expect(coverOf({ did: { ...did, crewBouts: 0 } }).detail).toBe('');
  });

  it.each([
    ['en', 'One bout, Longsword · One bout in the crew · One Workshop · One Workshop taught'],
    [
      'fr',
      'Un combat, Longsword · Un combat dans l’équipe d’arbitrage · Un atelier suivi · Un atelier animé',
    ],
  ] as const)('says one of each in %s', (locale, words) => {
    const did = { bouts: 1, crewBouts: 1, followed: 1, taught: 1 };
    expect(coverOf({ did }, locale).detail).toBe(words);
  });

  it.each([
    [{ piste: 34, table: 0 }, '34 bouts refereed', '34 combats arbitrés'],
    [{ piste: 0, table: 34 }, '34 bouts at the table', '34 combats à la table'],
    [{ piste: 30, table: 10 }, '34 bouts in the crew', '34 combats dans l’équipe d’arbitrage'],
    [{ piste: 1, table: 0, bouts: 1 }, 'One bout refereed', 'Un combat arbitré'],
    [{ piste: 0, table: 1, bouts: 1 }, 'One bout at the table', 'Un combat à la table'],
    [
      { piste: 1, table: 1, bouts: 1 },
      'One bout in the crew',
      'Un combat dans l’équipe d’arbitrage',
    ],
  ])('says of the crew what the card says: %o', (over, english, french) => {
    const crew = { ...EVERY_CARD.crew, ...over };
    const answer = recapOf([crew], { did: { bouts: 0, weapons: [], crewBouts: crew.bouts } });
    expect(facesIn(answer)[0]!.detail).toBe(english);
    expect(facesIn(answer, 'fr')[0]!.detail).toBe(french);
  });

  it('names somebody with one name only', () => {
    expect(coverOf({ person: { givenName: '', familyName: 'Fontaine' } }).sentence).toBe(
      'Fontaine',
    );
  });
});

describe('the grounds', () => {
  const groundsOf = (cards: RecapCard[]) => facesIn(recapOf(cards)).map(({ ground }) => ground);
  const { crew, thankYou, points } = EVERY_CARD;

  it('are red, red, paper, ink, red', () => {
    expect(groundsOf([EVERY_CARD.places, bestWin(), crew, points])).toEqual([
      'red',
      'red',
      'paper',
      'ink',
      'red',
    ]);
  });

  it.each([1, 2, 3])('are gold for a place of %i, and the others keep theirs', (at) => {
    const medal: RecapCard = { kind: 'places', best: place({ place: at }), others: [] };
    expect(groundsOf([medal, crew, thankYou])).toEqual(['red', 'gold', 'paper', 'ink']);
  });

  it('are not gold for a place of 4, nor for a medal in no Tournament', () => {
    expect(groundsOf([{ kind: 'places', best: place({ place: 4 }), others: [] }])[1]).toBe('red');
    expect(groundsOf([{ kind: 'places', best: place({ place: null }), others: [] }])[1]).toBe(
      'red',
    );
  });
});
