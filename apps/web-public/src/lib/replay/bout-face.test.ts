import { describe, expect, it } from 'vitest';
import type { Locale } from '@myclash/i18n/runtime';
import type { BoutPlace } from './bout-face';
import { BOUTS, face, faceIn, manyDuels, NAMES } from './bout-face.fixtures';
import { bout, LEA, MARC, series, THREE_DUELS } from './bouts.fixtures';

/** What the picture of a finished bout says (rulings 1952, 1953, 1958 to 1962; the design's tests 10 to 12). */

const oneLine = (text: string) => text.replaceAll('\n', ' ');

describe('the sentence', () => {
  it.each([
    ['a comeback', BOUTS.comeback, 'From 1–5 down to 7–6', 'Remontée de 1–5 à 7–6', ''],
    [
      'the last hit',
      BOUTS.lastHit,
      'Won on the last hit',
      'Victoire sur la dernière touche',
      '3–2',
    ],
    ['the lead', BOUTS.leadChanges, 'The lead changed 4 times', '4 changements de leader', '6–4'],
    ['ahead', BOUTS.ahead, 'Ahead from the first hit', 'En tête dès la première touche', '7–2'],
  ] as const)('of %s fills the paper, and the score is there too', (_, fought, en, fr, score) => {
    for (const [locale, words] of [
      ['en', en],
      ['fr', fr],
    ] as const) {
      const { sentence, big, score: under, ground, alt } = face(fought, { locale });
      expect([oneLine(sentence), big, under, ground]).toEqual([words, '', score, 'paper']);
      expect(alt).toContain([words, score].filter(Boolean).join(' '));
    }
  });

  it('of a comeback in rounds or in duels says so, and names the round whose line it draws', () => {
    expect(face(BOUTS.rounds)).toMatchObject({
      sentence: 'From 0–1\ndown to 2–1\nin rounds',
      detail: 'Round 3: 3–0',
      rows: [],
      line: { hers: [0, 1, 1, 3], other: [0, 0, 0, 0] },
    });
    const fr = face(BOUTS.rounds, { locale: 'fr' });
    expect(oneLine(fr.sentence)).toBe('Remontée de 0–1 à 2–1 en manches');
    expect(fr.detail).toBe('Manche 3\u00a0: 3–0');

    const duels = series(
      [
        ['b2', [0, 2], 'blue'],
        ['r2', [2, 0], 'red'],
        ['b1 r1', [1, 1], null],
        ['b1 r2', [2, 1], 'red'],
      ],
      { plan: THREE_DUELS },
    );
    expect(face(duels)).toMatchObject({
      sentence: 'From 0–1\ndown to 2–1\nin duels',
      detail: 'Extra duel: 2–1',
    });
    expect(oneLine(face(duels, { locale: 'fr' }).sentence)).toBe('Remontée de 0–1 à 2–1 en duels');
  });
});

describe('a bout with no story', () => {
  it('has the score, large, and its line', () => {
    expect(face(BOUTS.sevenNil)).toMatchObject({
      ground: 'red',
      big: '7–0',
      score: '',
      sentence: '',
      detail: '',
      line: { hers: [0, 2, 3, 5, 7], other: [0, 0, 0, 0, 0] },
    });
  });

  it('has the rounds or the duels won, and their unit', () => {
    const [fought, rounds] = series([
      ['r1', [1, 0], 'red'],
      ['r2', [2, 0], 'red'],
    ]);
    expect(face([fought, rounds])).toMatchObject({
      big: '2–0',
      sentence: 'in rounds',
      detail: 'Round 2: 2–0',
    });
    expect(face([fought, rounds], { locale: 'fr' }).sentence).toBe('en manches');
    expect(face(BOUTS.lastDuelLost)).toMatchObject({
      big: '2–1',
      sentence: 'in duels',
      line: null,
    });
    expect(face(BOUTS.lastDuelLost, { locale: 'fr' }).sentence).toBe('en duels');
  });

  it('has the score alone when it was given up, and says no word of it', () => {
    const { big, sentence, detail, line, rows } = face(
      bout('r2 b1', [2, 1], { endReason: 'forfeit' }),
    );
    expect({ big, sentence, detail, line, rows }).toEqual({
      big: '2–1',
      sentence: '',
      detail: '',
      line: null,
      rows: [],
    });
  });
});

describe('the winner', () => {
  it('comes first, in the names, the score and the line', () => {
    const blue = face(bout('b2 b1 r1', [1, 3]));
    expect(blue.kicker).toBe('Marc Petit\u00a0–\nLéa Fontaine');
    expect(blue.score).toBe('3–1');
    expect(blue.line).toEqual({ hers: [0, 2, 3, 3], other: [0, 0, 0, 1], even: false });
    expect(face(BOUTS.comeback).kicker).toBe('Léa Fontaine\u00a0–\nMarc Petit');
  });

  it.each([
    ['the lower', [2, 3], '2–3'],
    ['the same', [3, 3], '3–3'],
  ] as const)('is named when the score does not say it: %s score', (_, board, big) => {
    const hits = board[0] === 2 ? 'b2 r1 b1 r1' : 'b2 r1 b1 r2';
    const fought = bout(hits, board, { winnerSideId: LEA });
    expect(face(fought)).toMatchObject({
      big,
      sentence: 'Winner: Léa Fontaine',
      line: { even: false },
    });
    expect(face(fought, { locale: 'fr' }).sentence).toBe('Victoire\u00a0: Léa Fontaine');
  });

  it('is named in a bout of rounds too, with the unit', () => {
    const [fought, rounds] = series(
      [
        ['r1', [1, 0], 'red'],
        ['b1', [0, 1], 'blue'],
      ],
      { winnerSideId: MARC },
    );
    const { big, sentence, detail } = face([fought, rounds]);
    expect([big, sentence, detail]).toEqual([
      '1–1',
      'Winner: Marc Petit',
      'in rounds · Round 2: 1–0',
    ]);
  });

  it('is not named twice when the score says it', () => {
    for (const fought of [BOUTS.comeback, BOUTS.sevenNil, BOUTS.leadChanges, BOUTS.rounds])
      expect(face(fought).alt).not.toContain('Winner');
  });
});

describe('a draw', () => {
  it('says so, red first, with two lines of one width', () => {
    const fr = face(BOUTS.draw, { locale: 'fr' });
    expect([fr.big, fr.sentence]).toEqual(['3–3', 'Match nul']);
    expect(face(BOUTS.draw)).toMatchObject({
      kicker: 'Léa Fontaine\u00a0–\nMarc Petit',
      big: '3–3',
      sentence: 'Draw',
      line: { even: true },
    });
  });

  it('is not said of a bout whose winner is not stored and whose score is not level', () => {
    const { sentence, line } = face(bout('r2 b1', [2, 1], { winnerSideId: null }));
    expect([sentence, line?.even]).toEqual(['', false]);
  });

  it('in duels says the unit, and has the duels as rows', () => {
    const level = series(
      [
        ['r1', [1, 0], 'red'],
        ['b1', [0, 1], 'blue'],
      ],
      { plan: { ...THREE_DUELS, rounds: 2, extra: false } },
    );
    expect(face(level)).toMatchObject({
      big: '1–1',
      sentence: 'Draw',
      detail: 'in duels',
      rows: [
        { left: 'Duel 1', right: '1–0' },
        { left: 'Duel 2', right: '0–1' },
      ],
    });
  });

  it('of doubles alone has a line that never moves, and no word on them', () => {
    const made = face(BOUTS.doubles);
    expect(made.line).toEqual({ hers: [0, 0, 0, 0], other: [0, 0, 0, 0], even: true });
    expect(made.sentence).toBe('Draw');
  });
});

describe('the scores of the rounds', () => {
  it('stand as rows when the winner lost the last one, the winner’s number first', () => {
    const rows = [
      { left: 'Duel 1', right: '2–1' },
      { left: 'Duel 2', right: '2–0' },
      { left: 'Duel 3', right: '1–2' },
    ];
    expect(face(BOUTS.lastDuelLost)).toMatchObject({ rows, detail: '', line: null });
    const said = 'Duel 1, 2–1. Duel 2, 2–0. Duel 3, 1–2';
    expect(face(BOUTS.lastDuelLost).alt).toContain(said);
  });

  it('of a long series stand two on a line, and all of them are there', () => {
    const { rows, alt } = face(manyDuels(10, false));
    expect(rows).toEqual([
      { left: 'Duel 1: 2–0', right: 'Duel 2: 2–0' },
      { left: 'Duel 3: 2–0', right: 'Duel 4: 2–0' },
      { left: 'Duel 5: 2–0', right: 'Duel 6: 2–0' },
      { left: 'Duel 7: 0–1', right: 'Duel 8: 0–1' },
      { left: 'Duel 9: 0–1', right: 'Duel 10: 0–1' },
    ]);
    expect(alt).toContain('Duel 9: 0–1, Duel 10: 0–1');
  });

  it('name the extra duel, alone on its line when it is the last of an odd number', () => {
    const { rows } = face(manyDuels(10, true), { locale: 'fr' });
    expect(rows).toHaveLength(6);
    expect(rows.at(-1)).toEqual({ left: 'Duel supplémentaire\u00a0: 0–0', right: '' });
  });
});

describe('the foot', () => {
  const left = (place: Partial<BoutPlace>, locale: Locale = 'en') =>
    face(BOUTS.comeback, { place, locale }).foot.left;

  it.each([
    ['a semi-final', {}, 'Semi Final, Longsword', 'Demi-finale, Longsword'],
    ['the final', { roundToken: 'F' }, 'Final, Longsword', 'Finale, Longsword'],
    [
      'the bout for third place, which has the final’s own token',
      { roundToken: 'F', bronzeBout: true },
      'Bronze Match, Longsword',
      'Petite finale, Longsword',
    ],
    [
      'a Pool',
      { roundToken: null, poolName: 'Pool 3', phaseType: 'pool' },
      'Pool 3, Longsword',
      'Pool 3, Longsword',
    ],
    [
      'a Swiss round',
      { roundToken: 'S2', phaseType: 'swiss' },
      'Swiss Round 2, Longsword',
      'Ronde suisse 2, Longsword',
    ],
    ['a bout with no weapon', { weapon: '' }, 'Semi Final', 'Demi-finale'],
  ] as const)('names the round and the weapon of %s, then the Event', (_, place, en, fr) => {
    expect(left(place)).toEqual([en, 'Open des Deux Rives']);
    expect(left(place, 'fr')).toEqual([fr, 'Open des Deux Rives']);
  });

  it('leaves out what could not be read, and never shows a key or a code', () => {
    expect(left({ eventName: undefined })).toEqual(['Semi Final, Longsword']);
    // The summary of an older server.
    const old = { roundToken: undefined, poolName: undefined, weapon: undefined, phaseType: null };
    expect(left(old)).toEqual(['Open des Deux Rives']);
    expect(face(BOUTS.comeback).foot.right).toBe('MyClash');
  });
});

describe('what a screen reader and a search for words find', () => {
  it.each(Object.entries(BOUTS))('the alt says every word of the picture: %s', (_, fought) => {
    for (const locale of ['en', 'fr'] as const) {
      const made = face(fought, { locale });
      const words = [
        ...made.kicker.split('\n').map((name) => name.replace('\u00a0–', '')),
        ...made.sentence.split('\n'),
        ...[made.big, made.score, made.detail, made.foot.right, ...made.foot.left],
        ...made.rows.flatMap(({ left, right }) => [left, right]),
      ];
      for (const word of words) expect(made.alt).toContain(word);
      expect(made.alt).not.toMatch(/\n|\[|\{|–\.|\.\./u);
    }
  });

  it.each(Object.entries(BOUTS))('no word names a fault, or the one who lost: %s', (_, fought) => {
    const faults =
      /card|double|forfeit|penalt|disqualif|gave up|injur|lost|loser|lose|carton|forfait|pénalit|abandon|perd|blessure|défaite/iu;
    for (const locale of ['en', 'fr'] as const)
      expect(face(fought, { locale }).alt).not.toMatch(faults);
  });

  it('two names of 60 letters are whole', () => {
    const red = 'Maximilienne-Alexandrine Papadopoulou-Montgomery de la Tour V'.slice(0, 60);
    const blue = 'Jean-Christophe Vandenbroucke-Desrochers du Moulin de la Haye'.slice(0, 60);
    const { alt } = face(BOUTS.comeback, { names: { red, blue } });
    expect(alt.startsWith(`${red}. ${blue}. From 1–5 down to 7–6`)).toBe(true);
  });

  it('a score under zero has a minus, not a second dash', () => {
    const fought = bout('r3 cb1', [3, -1]);
    expect(face(fought).big).toBe('3–−1');
  });
});

describe('there is no picture', () => {
  it.each([
    ['of a bout given up at 0–0', bout('x', [0, 0], { endReason: 'forfeit', winnerSideId: LEA })],
    [
      'of a bout nobody fought',
      bout('', [0, 0], { startedAt: null, endReason: 'forfeit', winnerSideId: LEA }),
    ],
    ['of a double loss', bout('x x x', [0, 0], { endReason: 'max_doubles' })],
    ['of a hidden bout', bout('r2 b1', [2, 1], { hiddenFromPublic: true })],
    ['of a bout in play', bout('r2 b1', [2, 1], { status: 'running' })],
  ])('%s', (_, fought) => {
    expect(faceIn(fought)).toBeNull();
  });

  it('when a name could not be read', () => {
    expect(faceIn(BOUTS.comeback, { names: { ...NAMES, blue: '' } })).toBeNull();
    expect(faceIn(BOUTS.comeback, { names: { ...NAMES, red: '' } })).toBeNull();
  });
});
