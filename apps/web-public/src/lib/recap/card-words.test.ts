import { describe, expect, it } from 'vitest';
import type { Locale } from '@myclash/i18n/runtime';
import type { RecapCard } from '@myclash/types/recap';
import { EVERY_CARD, faceOf, place, SATURDAY, stage } from './recap.fixtures';

describe('the places', () => {
  const placesOf = (over: Parameters<typeof place>[0], locale: Locale = 'en') =>
    faceOf({ kind: 'places', best: place(over), others: [] }, locale);

  it('say the place, out of how many, and how far she went', () => {
    expect(placesOf({})).toMatchObject({
      kicker: 'Longsword Open',
      big: '12',
      suffix: 'th',
      sentence: 'of 42 Fighters',
      detail: 'Round of 16',
    });
    expect(placesOf({}, 'fr')).toMatchObject({
      suffix: 'e',
      sentence: 'sur 42 combattants',
      detail: 'Huitième de finale',
    });
  });

  it('name her team', () => {
    expect(placesOf({ team: 'Les Cèdres', of: 12, place: 5 })).toMatchObject({
      sentence: 'of 12 teams',
      detail: 'Round of 16 · With Les Cèdres',
    });
  });

  it.each([
    [1, 'Gold medal', 'Médaille d’or'],
    [2, 'Silver medal', 'Médaille d’argent'],
    [3, 'Bronze medal', 'Médaille de bronze'],
  ])('say the medal of a place of %i', (at, english, french) => {
    expect(placesOf({ place: at })).toMatchObject({
      sentence: english,
      detail: 'Out of 42 Fighters',
    });
    expect(placesOf({ place: at, team: 'Les Cèdres' }, 'fr')).toMatchObject({
      sentence: `${french} avec Les Cèdres`,
      detail: 'Parmi 42 équipes',
    });
  });

  it('say how far she went when no place was decided', () => {
    const face = placesOf({ place: null, of: null });
    expect(face).toMatchObject({ big: '', suffix: '', sentence: 'Round of 16', detail: '' });
    expect(face.alt).toContain('Longsword Open. Round of 16. ');
  });

  it.each([
    [{ pool: 'Pool 3' }, 'In the Pools', 'En poules'],
    [{ token: 'S3' }, 'In the Swiss rounds', 'En rondes suisses'],
    [{ token: 'LB2' }, 'Losers Round 2', 'Tour 2 du tableau des perdants'],
    [{ token: 'F' }, 'Final', 'Finale'],
    [{ token: 'F', bronze: true }, 'Bronze Match', 'Petite finale'],
  ])('name the stage %o by its usual name', (over, english, french) => {
    expect(placesOf({ reached: stage(over) }).detail).toBe(english);
    expect(placesOf({ reached: stage(over) }, 'fr').detail).toBe(french);
  });

  it('claim no stage and no number that is not known', () => {
    expect(placesOf({ of: null, reached: null })).toMatchObject({ sentence: '', detail: '' });
    // A round that no word names is not printed as its code.
    expect(placesOf({ reached: stage({ token: 'X9' }) }).detail).toBe('');
  });

  it('give each other Tournament a line, four at most', () => {
    const others = [
      place({ tournament: 'Sabre Open', place: 21, of: 30 }),
      place({ tournament: 'Rapier', place: null, of: null, reached: stage({ pool: 'Pool 1' }) }),
      place({ tournament: 'Dussack', place: 1, of: null }),
      place({ tournament: 'Buckler' }),
      place({ tournament: 'Messer' }),
    ];
    const card: RecapCard = { kind: 'places', best: place(), others };
    expect(faceOf(card).rows).toEqual([
      { left: 'Sabre Open', right: '21st of 30' },
      { left: 'Rapier', right: 'In the Pools' },
      { left: 'Dussack', right: '1st' },
      { left: 'Buckler', right: '12th of 42' },
    ]);
    expect(faceOf(card, 'fr').rows[0]).toEqual({ left: 'Sabre Open', right: '21e sur 30' });
  });
});

describe('the crew', () => {
  const crewOf = (over: Partial<typeof EVERY_CARD.crew>, locale: Locale = 'en') =>
    faceOf({ ...EVERY_CARD.crew, ...over }, locale);

  it.each([
    [{ piste: 34, table: 0 }, 'bouts refereed', 'combats arbitrés'],
    [{ piste: 0, table: 34 }, 'bouts at the table', 'combats à la table'],
    [{ piste: 30, table: 10 }, 'bouts in the crew', 'combats dans l’équipe d’arbitrage'],
    [{ piste: 1, table: 0, bouts: 1 }, 'bout refereed', 'combat arbitré'],
    [{ piste: 0, table: 1, bouts: 1 }, 'bout at the table', 'combat à la table'],
    [{ piste: 1, table: 1, bouts: 1 }, 'bout in the crew', 'combat dans l’équipe d’arbitrage'],
  ])('with %o reads "%s"', (over, english, french) => {
    expect(crewOf(over).sentence).toBe(english);
    expect(crewOf(over, 'fr').sentence).toBe(french);
  });

  it.each([
    [{ piste: 0, table: 34 }, 'The crew', 'L’équipe d’arbitrage'],
    [{ piste: 34, table: 0 }, 'Refereeing', 'Arbitrage'],
    [{ piste: 30, table: 10 }, 'Refereeing', 'Arbitrage'],
  ])('with %o is under "%s"', (over, english, french) => {
    expect(crewOf(over).kicker).toBe(english);
    expect(crewOf(over, 'fr').kicker).toBe(french);
  });

  it('gives the two counts to somebody who did both, whatever they add up to', () => {
    expect(crewOf({})).toMatchObject({
      big: '34',
      rows: [
        { left: 'On the piste', right: '30' },
        { left: 'At the table', right: '10' },
      ],
    });
    expect(crewOf({ table: 0 }).rows).toEqual([]);
  });

  it.each([
    [0, ''],
    [1, 'On one piste'],
    [4, 'On 4 pistes'],
  ])('with %i pistes known says "%s"', (pistes, detail) => {
    expect(crewOf({ pistes }).detail).toBe(detail);
  });
});

describe('the Workshops', () => {
  const taughtOf = (titles: string[], people: number) => faceOf({ kind: 'taught', titles, people });

  it('taught say how many people came, and nothing when nobody is known', () => {
    expect(taughtOf(['One', 'Two'], 14)).toMatchObject({
      big: '2',
      sentence: 'Workshops taught',
      detail: 'With 14 people',
      rows: [
        { left: 'One', right: '' },
        { left: 'Two', right: '' },
      ],
    });
    expect(taughtOf(['One'], 1)).toMatchObject({
      sentence: 'Workshop taught',
      detail: 'With one person',
    });
    expect(taughtOf(['One'], 0).detail).toBe('');
  });

  it('followed name their instructors, when there is one to name', () => {
    expect(faceOf(EVERY_CARD.workshops)).toMatchObject({
      big: '2',
      sentence: 'Workshops',
      rows: [
        { left: 'Binding at the crossguard', right: 'Iris Morel, Paul Girard' },
        { left: 'Dussack, first steps', right: '' },
      ],
    });
    const one: RecapCard = { kind: 'workshops', workshops: [{ title: 'One', instructors: [] }] };
    expect(faceOf(one).sentence).toBe('Workshop');
    expect(faceOf(one).alt).toBe(
      'Learned. 1 Workshop. One. Léa Fontaine, Open des Deux Rives. MyClash',
    );
  });

  it('count six and show the first four', () => {
    const face = taughtOf(['1', '2', '3', '4', '5', '6'], 3);
    expect(face.big).toBe('6');
    expect(face.rows.map(({ left }) => left)).toEqual(['1', '2', '3', '4']);
  });

  it('of practice say how long, and with whom', () => {
    const practice = (minutes: number, others: number) =>
      faceOf({ kind: 'practice', ms: minutes * 60_000, others });
    expect(practice(210, 28)).toMatchObject({
      big: '3\u00a0h\u00a030',
      detail: 'With 28 other people',
    });
    expect(practice(60, 1)).toMatchObject({ big: '1\u00a0h', detail: 'With one other person' });
    expect(practice(45, 0)).toMatchObject({ big: '45 mins', detail: '' });
  });
});

describe('the teammates', () => {
  const teamOf = (names: string[], locale: Locale = 'en') =>
    faceOf({ kind: 'teammates', team: 'Les Cèdres', names }, locale);
  const cellsOf = (names: string[]) =>
    teamOf(names).rows.flatMap(({ left, right }) => [left, right]);
  const NINE = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I'];

  it('are a line each up to four', () => {
    expect(faceOf(EVERY_CARD.teammates)).toMatchObject({
      big: '4',
      sentence: 'Fighters, one team',
      detail: 'Les Cèdres',
      rows: [
        { left: 'Marc Petit', right: '' },
        { left: 'Hugo Blanc', right: '' },
        { left: 'Tom Mercier', right: '' },
        { left: 'Paul Girard', right: '' },
      ],
    });
  });

  it('are two on a line above four, so that nobody is left out', () => {
    const { big, rows } = teamOf(['A', 'B', 'C', 'D', 'E']);
    expect(big).toBe('5');
    expect(rows).toEqual([
      { left: 'A', right: 'B' },
      { left: 'C', right: 'D' },
      { left: 'E', right: '' },
    ]);
  });

  it('are eight names at most: above that the last place says how many more', () => {
    expect(cellsOf(NINE.slice(0, 8))).toEqual(NINE.slice(0, 8));
    expect(cellsOf(NINE)).toEqual(['A', 'B', 'C', 'D', 'E', 'F', 'G', '+2']);
    expect(teamOf(NINE).big).toBe('9');
  });

  it('always show the reader', () => {
    const first = ['Léa Fontaine', ...NINE];
    expect(cellsOf(first)).toEqual(['Léa Fontaine', 'A', 'B', 'C', 'D', 'E', 'F', '+3']);
    const last = [...NINE, 'Léa Fontaine'];
    expect(cellsOf(last)).toEqual(['A', 'B', 'C', 'D', 'E', 'F', 'Léa Fontaine', '+3']);
  });

  it('are all said to a screen reader, and "+3" is not', () => {
    const { alt } = teamOf([...NINE, 'Léa Fontaine']);
    expect(alt).toBe(
      'Shoulder to shoulder. 10 Fighters, one team. Les Cèdres. A. B. C. D. E. F. G. H. I. ' +
        'Léa Fontaine. Léa Fontaine, Open des Deux Rives. MyClash',
    );
  });

  it('are called with a word that fits every reader', () => {
    expect(teamOf(NINE, 'fr').sentence).toBe('personnes, une équipe');
  });

  it('of a team of one name depend on no gender', () => {
    expect(teamOf(['Tom Mercier']).sentence).toBe('name on the team sheet');
    expect(teamOf(['Tom Mercier'], 'fr').sentence).toBe('nom sur la feuille d’équipe');
  });
});

describe('the best number', () => {
  const pointsOf = (points: number, bouts: number, fastestMs: number | null = null) =>
    faceOf({ kind: 'points', points, bouts, fastestMs });

  it('is the wins in a row', () => {
    expect(faceOf(EVERY_CARD.winsInARow)).toMatchObject({
      big: '4',
      sentence: 'wins in a row',
      detail: 'In 7 bouts',
    });
  });

  it('is the points, in how many bouts', () => {
    expect(pointsOf(29, 7)).toMatchObject({
      kicker: 'Points scored',
      big: '29',
      sentence: 'in 7 bouts',
      detail: '',
    });
    expect(pointsOf(1, 1)).toMatchObject({ kicker: 'Point scored', sentence: 'in one bout' });
  });

  it.each([
    [4_000, 'The fastest came 4 seconds after the start.'],
    [9_600, 'The fastest came 10 seconds after the start.'],
    [1_200, 'The fastest came one second after the start.'],
    // Never "0 seconds after the start".
    [300, 'The fastest came one second after the start.'],
  ])('says a hit at %i ms as "%s"', (fastestMs, words) => {
    expect(pointsOf(29, 7, fastestMs).detail).toBe(words);
  });
});

describe('the people met', () => {
  const metOf = (opponents: number, firstTime: number | null, locale: Locale = 'en') =>
    faceOf({ kind: 'peopleMet', opponents, firstTime, clubs: [] }, locale);

  it('are a number, the first times and the clubs', () => {
    expect(faceOf(EVERY_CARD.peopleMet)).toMatchObject({
      big: '7',
      sentence: 'opponents',
      detail: '5 for the first time on MyClash',
      rows: [
        { left: 'Lames du Rhône', right: '3' },
        { left: 'Cercle de la Halle', right: '2' },
      ],
    });
  });

  it('say nothing of a first time that cannot be said', () => {
    expect(metOf(7, null).detail).toBe('');
  });

  it('say it with no number when everybody was new', () => {
    expect(metOf(7, 7).detail).toBe('For the first time on MyClash');
    expect(metOf(1, 1)).toMatchObject({
      sentence: 'opponent',
      detail: 'For the first time on MyClash',
    });
    expect(metOf(1, 1, 'fr').sentence).toBe('adversaire');
  });
});

describe('the referee’s time and thanks', () => {
  it.each([
    [310, '5\u00a0h\u00a010', '5\u00a0h\u00a010'],
    [305, '5\u00a0h\u00a005', '5\u00a0h\u00a005'],
    [300, '5\u00a0h', '5\u00a0h'],
    [59.8, '1\u00a0h', '1\u00a0h'],
    [35, '35 mins', '35\u00a0min'],
  ])('%d minutes read %s', (minutes, english, french) => {
    const card: RecapCard = { kind: 'timeAtPiste', ms: minutes * 60_000 };
    // A number of hours never leaves its "h". The minutes alone are written by the browser, as each language does.
    expect(faceOf(card).big).toBe(english);
    expect(faceOf(card, 'fr').big).toBe(french);
  });

  it('thank for one Fighter and for many', () => {
    expect(faceOf(EVERY_CARD.thankYou).sentence).toBe('Fighters could fight because of you');
    const one: RecapCard = { kind: 'thankYou', fighters: 1 };
    expect(faceOf(one).sentence).toBe('Fighter could fight because of you');
    expect(faceOf(one, 'fr').sentence).toBe('personne a pu combattre grâce à vous');
  });
});

describe('the bouts for the medals', () => {
  type Bouts = typeof EVERY_CARD.medalBouts.bouts;
  const medalsOf = (bouts: Bouts, locale: Locale = 'en') =>
    faceOf({ kind: 'medalBouts', bouts }, locale);
  const final = { medal: 'final' as const, weapon: 'Longsword', at: '2026-12-13T15:40:00Z' };
  const third = { ...final, medal: 'third' as const, at: SATURDAY };

  it('are under words that nobody can read as a bout she fought, true for the table too', () => {
    expect(medalsOf([final]).kicker).toBe('In the crew');
    expect(medalsOf([final], 'fr').kicker).toBe('Dans l’équipe d’arbitrage');
  });

  it('of one say the weapon and when, on the Event’s clock', () => {
    expect(medalsOf([final])).toMatchObject({
      big: '1',
      sentence: 'final',
      detail: 'Longsword · Sunday 16:40',
      rows: [],
    });
    expect(medalsOf([third], 'fr')).toMatchObject({
      sentence: 'petite finale',
      detail: 'Longsword · samedi 10:30',
    });
    expect(medalsOf([{ ...final, weapon: null, at: null }]).detail).toBe('');
  });

  it('of several are a line each', () => {
    expect(medalsOf([final, { ...final, weapon: null, at: null }])).toMatchObject({
      big: '2',
      sentence: 'finals',
      detail: '',
      rows: [
        { left: 'Longsword', right: 'Sunday 16:40' },
        { left: 'Final', right: '' },
      ],
    });
    expect(medalsOf([third, third]).sentence).toBe('bronze bouts');
  });

  it('of both kinds say which is which', () => {
    expect(medalsOf([third, final])).toMatchObject({
      sentence: 'bouts for a medal',
      rows: [
        { left: 'Bronze Match · Longsword', right: 'Saturday 10:30' },
        { left: 'Final · Longsword', right: 'Sunday 16:40' },
      ],
    });
  });
});
