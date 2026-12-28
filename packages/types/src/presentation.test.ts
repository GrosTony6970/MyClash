import { describe, expect, it } from 'vitest';
import {
  boutDepth,
  bracketTokenOf,
  canBePresented,
  isBronzeBout,
  medalBoutOf,
  pasteOnOneLine,
  PRESENTATION_FROM,
  PRESENTATION_TEXT_MAX,
  presentationStepOf,
  presentationTextOf,
  presentedStageOf,
  shownPresentationText,
  type BoutPlace,
} from './presentation';

/**
 * Which bouts can be presented on the big screen (ruling 1823), from the Tournament's setting and
 * the bout's place. The rounds are the generators': single elimination counts to its final;
 * double elimination runs its winners' rounds, then its losers' ones, then the grand final.
 */

const single = (size: number, round: number, position = 1): BoutPlace => ({
  phaseType: 'single_elim',
  round,
  position,
  config: { bracketSize: size },
});
const double = (over: object, round: number, position = 1): BoutPlace => ({
  phaseType: 'double_elim',
  round,
  position,
  config: { bracketSize: 8, wbRounds: 3, lbRounds: 4, secondChanceTarget: 'gold', ...over },
});

describe('presentedStageOf', () => {
  it.each<[string, BoutPlace, string | null]>([
    ['16: the final', single(16, 4), 'finals'],
    ['16: the bronze bout', single(16, 4, 2), 'finals'],
    ['16: a semi-final', single(16, 3), 'semis'],
    ['16: a quarter-final', single(16, 2), 'quarters'],
    ['16: a round of 16', single(16, 1), null],
    ['8: a quarter-final is its first round', single(8, 1), 'quarters'],
    ['4: a semi-final', single(4, 1), 'semis'],
    ['a play-in', single(8, 0), null],
    ['gold: the grand final', double({}, 8), 'finals'],
    ['gold: the reset', double({}, 9), 'finals'],
    ['gold: the last losers bout', double({}, 7), 'finals'],
    ['gold: an earlier losers bout', double({}, 6), null],
    ['gold: the winners final', double({}, 3), 'semis'],
    ['gold: a winners semi-final', double({}, 2), 'quarters'],
    [
      'bronze: the winners final is the final',
      double({ secondChanceTarget: 'bronze', lbRounds: 3, bronzeMatch: true }, 3),
      'finals',
    ],
    [
      'bronze: the bronze bout',
      double({ secondChanceTarget: 'bronze', lbRounds: 3, bronzeMatch: true }, 6),
      'finals',
    ],
    [
      'bronze, no bronze bout: the last losers round',
      double({ secondChanceTarget: 'bronze', lbRounds: 2, bronzeMatch: false }, 5, 2),
      null,
    ],
    [
      'bronze: a winners semi-final',
      double({ secondChanceTarget: 'bronze', lbRounds: 3, bronzeMatch: true }, 2),
      'semis',
    ],
    [
      'bronze: a winners quarter-final',
      double({ secondChanceTarget: 'bronze', lbRounds: 3, bronzeMatch: true }, 1),
      'quarters',
    ],
    ['a Pool bout', { phaseType: 'pool', round: null, position: null, config: {} }, null],
    ['a Swiss bout', { phaseType: 'swiss', round: null, position: null, config: {} }, null],
    [
      'a bout made by hand',
      { phaseType: 'single_elim', round: null, position: null, config: { bracketSize: 8 } },
      null,
    ],
  ])('%s', (_name, place, stage) => expect(presentedStageOf(place)).toBe(stage));

  // Every round of each bracket, first to last, so no round is left out of the table.
  const stagesOf = (rounds: number, at: (round: number) => BoutPlace) =>
    Array.from({ length: rounds + 1 }, (_, round) => presentedStageOf(at(round)));

  it.each<[number, Array<string | null>]>([
    [4, [null, 'semis', 'finals']],
    [8, [null, 'quarters', 'semis', 'finals']],
    [16, [null, null, 'quarters', 'semis', 'finals']],
  ])('single elimination of %i, its play-in first', (size, stages) => {
    expect(stagesOf(stages.length - 1, (round) => single(size, round))).toEqual(stages);
  });

  it.each<[string, object, Array<string | null>]>([
    [
      'gold, 4',
      { bracketSize: 4, wbRounds: 2, lbRounds: 2 },
      [null, 'quarters', 'semis', null, 'finals', 'finals', 'finals'],
    ],
    [
      'gold, 16',
      { bracketSize: 16, wbRounds: 4, lbRounds: 6 },
      [
        ...[null, null, null, 'quarters', 'semis'],
        ...[null, null, null, null, null, 'finals'],
        ...['finals', 'finals'],
      ],
    ],
    [
      'bronze, 4',
      {
        bracketSize: 4,
        wbRounds: 2,
        lbRounds: 1,
        secondChanceTarget: 'bronze',
        bronzeMatch: true,
      },
      [null, 'semis', 'finals', 'finals'],
    ],
    [
      'bronze, 16',
      {
        bracketSize: 16,
        wbRounds: 4,
        lbRounds: 5,
        secondChanceTarget: 'bronze',
        bronzeMatch: true,
      },
      [null, null, 'quarters', 'semis', 'finals', null, null, null, null, 'finals'],
    ],
    [
      'bronze with no bronze bout, 16',
      {
        bracketSize: 16,
        wbRounds: 4,
        lbRounds: 4,
        secondChanceTarget: 'bronze',
        bronzeMatch: false,
      },
      [null, null, 'quarters', 'semis', 'finals', null, null, null, null],
    ],
  ])('double elimination, %s, its play-in first', (_name, config, stages) => {
    expect(stagesOf(stages.length - 1, (round) => double(config, round))).toEqual(stages);
  });

  it('gold, a second-chance field of 2: no losers bout, and the winners final stays a semi-final', () => {
    const config = { bracketSize: 4, wbRounds: 2, lbRounds: 0 };
    expect(presentedStageOf(double(config, 2))).toBe('semis');
    expect(presentedStageOf(double(config, 3))).toBe('finals');
  });

  it('reads the size of an older bracket under its other name', () => {
    expect(presentedStageOf({ ...single(8, 3), config: { mainBracketSize: 8 } })).toBe('finals');
  });

  it('a double elimination that does not say its mode plays its second chance for gold', () => {
    const place = double({ secondChanceTarget: undefined }, 3);
    expect(presentedStageOf(place)).toBe('semis');
  });

  it('a bracket with no config names no round, so nothing is presented', () => {
    expect(presentedStageOf({ ...single(8, 3), config: null })).toBeNull();
  });
});

describe('the medal of a bout, and how far it is', () => {
  const BRONZE = { secondChanceTarget: 'bronze', lbRounds: 3, bronzeMatch: true };
  const NO_BRONZE_BOUT = { secondChanceTarget: 'bronze', lbRounds: 2, bronzeMatch: false };
  const outside = (phaseType: string) => ({ phaseType, round: null, position: null, config: {} });

  it.each<[string, BoutPlace, string | null, 'final' | 'third' | null, number]>([
    ['the final', single(16, 4), 'F', 'final', 1000],
    ['the bronze bout', single(16, 4, 2), 'F', 'third', 999],
    ['a semi-final', single(16, 3), 'SF', null, 3],
    ['a round of 16', single(16, 1), 'R16', null, 1],
    ['a play-in', single(8, 0), 'PI', null, 0],
    ['gold: the grand final', double({}, 8), 'GF', 'final', 1000],
    ['gold: the reset', double({}, 9), 'GFR', 'final', 1000],
    ['gold: the last losers bout', double({}, 7), 'LB4', 'third', 999],
    ['gold: the winners final', double({}, 3), 'WBF', null, 3],
    ['gold: a play-in', double({}, 0), 'PI', null, 0],
    ['bronze: the winners final', double(BRONZE, 3), 'WBF', 'final', 1000],
    ['bronze: the bronze bout', double(BRONZE, 6), 'LB3', 'third', 999],
    ['bronze, no bronze bout: the last losers round', double(NO_BRONZE_BOUT, 5, 2), 'LB2', null, 2],
    ['a Pool bout', outside('pool'), null, null, -1],
    ['a bout made by hand', outside('single_elim'), null, null, -1],
  ])('%s', (_name, place, token, medal, depth) => {
    expect([bracketTokenOf(place), medalBoutOf(place), boutDepth(place)]).toEqual([
      token,
      medal,
      depth,
    ]);
  });

  it('the losers of the winners’ round r come into the losers’ round 2(r − 1), further than that round', () => {
    // Winners' rounds 1 to 4, then losers' rounds 1 to 6.
    const depthOf = (round: number) =>
      boutDepth(double({ bracketSize: 16, wbRounds: 4, lbRounds: 6 }, round));
    expect([1, 2, 3, 4].map(depthOf)).toEqual([1, 2, 3, 4]);
    expect([5, 6, 7, 8, 9].map(depthOf)).toEqual([1.5, 2, 2.5, 3, 3.5]);
  });
});

describe('canBePresented', () => {
  const FINAL = single(8, 3);
  const SEMI = single(8, 2);
  const QUARTER = single(8, 1);

  it.each<[unknown, boolean, boolean, boolean]>([
    ['off', false, false, false],
    ['finals', true, false, false],
    ['semis', true, true, false],
    ['quarters', true, true, true],
    // A setting nobody can name offers nothing.
    ['everything', false, false, false],
    [undefined, false, false, false],
    [null, false, false, false],
  ])('%s: the final %s, a semi-final %s, a quarter-final %s', (from, final, semi, quarter) => {
    expect([FINAL, SEMI, QUARTER].map((place) => canBePresented(from, place))).toEqual([
      final,
      semi,
      quarter,
    ]);
  });

  it('never a round of 16 nor a Pool bout, at the widest setting', () => {
    expect(canBePresented('quarters', single(16, 1))).toBe(false);
    const pool = { phaseType: 'pool', round: null, position: null, config: {} };
    expect(canBePresented('quarters', pool)).toBe(false);
  });

  it('knows four settings', () => {
    expect(PRESENTATION_FROM).toEqual(['off', 'finals', 'semis', 'quarters']);
  });
});

describe('isBronzeBout', () => {
  const BRONZE = { secondChanceTarget: 'bronze', lbRounds: 3, bronzeMatch: true };

  it.each<[string, BoutPlace, boolean]>([
    ['the bronze bout of a single elimination', single(16, 4, 2), true],
    ['its final', single(16, 4), false],
    ['its second semi-final', single(16, 3, 2), false],
    ['the bronze bout of a second chance for bronze', double(BRONZE, 6), true],
    ['its winners final', double(BRONZE, 3), false],
    // Its loser is third, but its winner goes on to the grand final.
    ['the last losers bout of a second chance for gold', double({}, 7), false],
    [
      'the last losers round of a second chance for bronze with no bronze bout',
      double({ ...BRONZE, lbRounds: 2, bronzeMatch: false }, 5, 2),
      false,
    ],
    ['a Pool bout', { phaseType: 'pool', round: null, position: null, config: {} }, false],
  ])('%s', (_name, place, bronze) => expect(isBronzeBout(place)).toBe(bronze));
});

describe('presentationStepOf', () => {
  it.each([
    [0, null],
    [1, 1],
    [4, 4],
    [5, null],
    ['2', null],
    [null, null],
  ])('%j is %j', (value, step) => expect(presentationStepOf(value)).toBe(step));
});

/** The small text of a Fighter's own step (rulings 1825, 1835). */
describe('presentationTextOf', () => {
  const eighty = 'a'.repeat(PRESENTATION_TEXT_MAX);

  it('takes 80 characters, and refuses 81', () => {
    expect(PRESENTATION_TEXT_MAX).toBe(80);
    expect(presentationTextOf(eighty)).toEqual({ text: eighty });
    expect(presentationTextOf(`${eighty}a`)).toEqual({ refused: 'too_long' });
  });

  it('cuts the spaces at the ends, and does not count them', () => {
    expect(presentationTextOf(`  ${eighty}  `)).toEqual({ text: eighty });
    expect(presentationTextOf(' Never  late. ')).toEqual({ text: 'Never  late.' });
  });

  it.each([
    ['a new line', '\n'],
    ['a carriage return', '\r'],
    ['a line separator', '\u2028'],
    ['a paragraph separator', '\u2029'],
  ])('refuses %s', (_name, mark) => {
    expect(presentationTextOf(`Never${mark}late.`)).toEqual({ refused: 'line_break' });
  });

  it.each(['', '   '])('reads %j as no text', (input) => {
    expect(presentationTextOf(input)).toEqual({ text: null });
  });

  it.each([
    ['a zero-width space', '\u200b'],
    ['a zero-width joiner', '\u200d'],
    ['a word joiner', '\u2060'],
    ['a byte order mark', '\ufeff'],
    ['a soft hyphen', '\u00ad'],
    ['a Hangul filler', '\u3164'],
    ['an empty Braille cell', '\u2800'],
    ['a direction mark', '\u202e'],
    ['several, with spaces', ' \u200b \u2060\u00ad '],
  ])('reads %s alone as no text: the hall would see nothing', (_name, input) => {
    expect(presentationTextOf(input)).toEqual({ text: null });
  });

  it('keeps an invisible mark inside a text: an emoji may be made with one', () => {
    const family = '\u{1f469}\u200d\u{1f680}';
    expect(presentationTextOf(family)).toEqual({ text: family });
  });

  // Postgres refuses half an emoji in JSON, and the whole save of the profile with it.
  it.each([
    ['its first half', 'Never late \ud83d', 'Never late'],
    ['its second half', '\ude00 Never late', 'Never late'],
    ['the two halves, apart', 'a\ud83db\ude00c', 'abc'],
    ['half an emoji alone', '\ud83d', null],
  ])('drops half an emoji: %s', (_name, input, text) => {
    expect(presentationTextOf(input)).toEqual({ text });
  });

  it('keeps a whole emoji', () => {
    expect(presentationTextOf('Never late \u{1f600}')).toEqual({ text: 'Never late \u{1f600}' });
  });

  it('keeps markup as it was typed: a screen shows it as text', () => {
    expect(presentationTextOf('<b>Anna</b>')).toEqual({ text: '<b>Anna</b>' });
  });
});

describe('pasteOnOneLine', () => {
  /** A text box as the browser has it: what `setRangeText` does, and the caret after it. */
  const box = (value: string, selectionStart = value.length, selectionEnd = selectionStart) => ({
    value,
    selectionStart,
    selectionEnd,
    setRangeText(text: string, start: number, end: number) {
      this.value = this.value.slice(0, start) + text + this.value.slice(end);
    },
  });

  /** The text after the paste; null when it is left to the browser. */
  const after = (into: ReturnType<typeof box>, pasted: string) =>
    pasteOnOneLine(into, pasted) ? into.value : null;

  it.each(['\n', '\r', '\r\n', '\n\n', '\u2028', '\u2029'])(
    'makes one space of the line break %j',
    (mark) => {
      expect(after(box(''), `Never${mark}late.`)).toBe('Never late.');
    },
  );

  it('pastes where the caret is, over what is selected', () => {
    expect(after(box('I am never late.', 5, 10), 'not\nyet')).toBe('I am not yet late.');
  });

  it('cuts what does not fit, as the browser does, and leaves the rest of the text', () => {
    const typed = 'b'.repeat(PRESENTATION_TEXT_MAX - 3);
    expect(after(box(typed, 0), 'a\naaaa')).toBe(`a a${typed}`);
  });

  it('never leaves half an emoji at the cut', () => {
    const typed = 'b'.repeat(PRESENTATION_TEXT_MAX - 4);
    // Room for four: "a", the space, "c" and the first half of the emoji.
    expect(after(box(typed), 'a\nc\u{1f600}')).toBe(`${typed}a c`);
    // Room for five: the emoji fits.
    expect(after(box(typed.slice(1)), 'a\nc\u{1f600}')).toBe(`${typed.slice(1)}a c\u{1f600}`);
  });

  it('leaves a paste with no line break to the browser', () => {
    const typed = box('Never ');
    expect(after(typed, 'late.')).toBeNull();
    expect(typed.value).toBe('Never ');
  });
});

describe('shownPresentationText', () => {
  const both = { profileText: 'From the profile', eventText: 'From the organiser' };

  it.each([
    ['profile', both, 'From the profile'],
    ['profile', { ...both, profileText: null }, null],
    ['event', both, 'From the organiser'],
    ['hidden', both, null],
  ] as const)('%s, over %j', (source, texts, shown) => {
    expect(shownPresentationText({ ...texts, source })).toBe(shown);
  });
});
