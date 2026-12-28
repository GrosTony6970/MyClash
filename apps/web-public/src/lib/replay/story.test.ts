import { DEFAULT_MATCH_FORMAT_CONFIG, type MatchFormatConfig } from '@myclash/types';
import { describe, expect, it } from 'vitest';
import type { FoughtRound } from './bout-rounds';
import { bout, LEA, MARC, series, THREE_DUELS, type Over } from './bouts.fixtures';
import type { Pair } from './steps';
import { pictureOf, storyOf, type PrintedBout, type Story } from './story';

/**
 * What the picture of a bout tells (rulings 1957 to 1962; the design's tests 10 and 12): each story with
 * a bout that has it, and the ones that just miss it.
 */
type Bout = [PrintedBout, readonly FoughtRound[]];
type Case = [what: string, one: Bout, story: Story | null];

const lastHit: Story = { kind: 'lastHit' };
const ahead: Story = { kind: 'aheadFromStart' };
const changes = (count: number): Story => ({ kind: 'leadChanges', count });
const comeback = (from: Pair, to: Pair, unit: 'points' | 'rounds' | 'duels' = 'points'): Story => ({
  kind: 'comeback',
  from,
  to,
  unit,
});

const COMEBACK = 'b2 r1 b1 b2 r1 r2 x r1 b1 r2';
const matchFormat: MatchFormatConfig = {
  ...DEFAULT_MATCH_FORMAT_CONFIG,
  scoringDirection: 'reverse_zero_loses',
  pointCap: 5,
};
const DOWN: Over = { matchFormat };

const table = (cases: Case[]) =>
  it.each(cases)('%s', (_, one, story) => {
    expect(storyOf(...one)).toEqual(story);
  });

describe('a comeback', () => {
  table([
    ['from 1–5 down to 7–6', bout(COMEBACK, [7, 6]), comeback([1, 5], [7, 6])],
    ['blue’s: its number first', bout('r2 b1 r1 b2 b1', [3, 4]), comeback([1, 3], [4, 3])],
    ['behind by just a third of 6', bout('b2 r2 r2 b1 r2', [6, 3]), comeback([0, 2], [6, 3])],
    ['behind by 3, to win on 7', bout('b3 r2 r2 b1 r1 b1 r2', [7, 5]), comeback([0, 3], [7, 5])],
    ['no: by 2, less than a third of 7', bout('b2 r2 b2 r2 b2 r2 r1', [7, 6]), lastHit],
    ['no: by 1, a third of 3 but not two', bout('b1 r1 b1 r2', [3, 2]), null],
    [
      'the last score of two that are as far behind; before the last hit, true as well',
      bout('b2 r1 b1 r2 r1', [4, 3]),
      comeback([1, 3], [4, 3]),
    ],
    ['no: a bout that counts down', bout('b2 r1 r1 r1 n', [3, 2], DOWN), null],
  ]);
});

// A number that falls inside the sentence, or one below 0, is a card that the sentence tells (1959).
describe('a comeback shows no card', () => {
  table([
    ['on the loser: 0–2, never 0–3', bout('b3 cb1 r1 r1 r1', [3, 2]), comeback([0, 2], [3, 2])],
    ['on the winner: 0–2, never −1–2', bout('cr1 b2 r1 r2 r1', [3, 2]), comeback([0, 2], [3, 2])],
    ['no: behind through −2–0 alone', bout('cr2 r3 b1 r2 b1', [3, 2]), null],
    ['no: the winner had 4–6, and ends on 3–1', bout('r4 b6 cb5 cr2 r1', [3, 1]), null],
    ['no: 0–3 alone was far enough, so the next story', bout('b3 cb2 r1 r1', [2, 1]), lastHit],
  ]);
});

describe('won on the last hit', () => {
  table([
    ['from a level score', bout('r1 b1 r1', [2, 1]), lastHit],
    ['an afterblow where both score', bout('b1 r1 r2/1', [3, 2]), lastHit],
    ['an afterblow worth more than the hit it answers', bout('b1 r1 b1/2', [3, 2]), lastHit],
    ['from a tie that a card made', bout('r1 r1 b1 cr1 r1', [2, 1]), lastHit],
    ['in a bout that counts down', bout('b2 r2 r1', [3, 2], DOWN), lastHit],
    ['no: a card breaks the tie', bout('r1 b1 r1 b1 cb1', [2, 1]), null],
    ['no: both score, and the winner was ahead', bout('b1 r1 r1 r2/1', [4, 2]), null],
    ['no: a double comes after it', bout('b1 r1 r1 x', [2, 1]), null],
    ['no: a card without points comes after it', bout('b1 r1 r1 cb0', [2, 1]), null],
    ['a card at one time with the last hit, written after it', bout('b1 r1 r2 +cb0', [3, 1]), null],
  ]);
});

describe('the lead changed', () => {
  table([
    ['three times', bout('b1 r2 b2 r2', [4, 3]), changes(3)],
    ['four times', bout('r1 b2 r2 b2 r2', [5, 4]), changes(4)],
    ['also by a card', bout('b1 r2 cr2 r2', [2, 1]), changes(3)],
    ['no: twice', bout('r1 b2 r2', [3, 2]), null],
    ['no: a level score is no change', bout('r1 b1 r1 b1 r1 b1 r1 r1', [5, 3]), null],
  ]);
});

describe('ahead from the first hit', () => {
  table([
    ['to the end', bout('r1 r1 b1 r1', [3, 1]), ahead],
    ['after a double and a card without points', bout('cr0 x r1 r1 b1', [2, 1]), ahead],
    ['with an afterblow that both score', bout('r2/1 r1', [3, 1]), ahead],
    ['by the score, though the other side struck first', bout('b1/2 r1 b1', [3, 2]), ahead],
    ['in a bout that counts down', bout('r2 b1 r1', [4, 2], DOWN), ahead],
    ['no: level once', bout('r1 b1 r1 r1', [3, 1]), null],
    ['no: a card made the lead', bout('cb1 r2 b2 r1', [3, 1]), null],
    ['no: a card made the score level', bout('r1 cr1 r1 r1 b1 r1', [3, 1]), null],
  ]);
});

describe('no story', () => {
  table([
    ['of a 7–0', bout('r3 r4', [7, 0]), null],
    ['of a loser that a card took to 0, or below', bout('b3 cb3 r1 r1', [2, 0]), null],
    ['(below)', bout('b3 cb4 r1 r1', [2, -1]), null],
    ['of a winner on the lower score', bout('r1 r1 b1', [2, 1], { winnerSideId: MARC }), null],
    ['of a winner on the same score', bout('b2 r2', [2, 2], { winnerSideId: LEA }), null],
    ['of a draw', bout('b2 r2', [2, 2]), null],
    [
      'of a bout with no winner, whatever its score',
      bout('r1 b1 r1', [2, 1], { winnerSideId: null }),
      null,
    ],
    ['of a bout with only doubles', bout('x x', [0, 0]), null],
    ['of one hit', bout('b1/2', [2, 1]), null],
    ['of a bout given up, its score kept', bout(COMEBACK, [7, 6], { endReason: 'forfeit' }), null],
    ['of a black card', bout(COMEBACK, [7, 6], { endReason: 'black_card' }), null],
    ['of a result put by hand', bout(COMEBACK, [8, 6], { endReason: 'override' }), null],
    ['of a live bout', bout(COMEBACK, [7, 6], { status: 'running' }), null],
  ]);
});

const RED = ['r1 b1 r1', [2, 1], 'red'] as const;
const BLUE = ['b1', [0, 1], 'blue'] as const;
const LEVEL = ['r1 b1', [1, 1], null, 'time_limit'] as const;
const FIVE_DUELS: Over = { plan: { ...THREE_DUELS, rounds: 5 } };

describe('a bout of rounds or duels tells its rounds', () => {
  table([
    ['one round behind is enough', series([BLUE, RED, RED]), comeback([0, 1], [2, 1], 'rounds')],
    [
      'in duels, and the winner may lose the last one',
      series([BLUE, RED, RED, RED, BLUE], FIVE_DUELS),
      comeback([0, 1], [3, 2], 'duels'),
    ],
    [
      'the drawn duel counts for nobody',
      series([BLUE, LEVEL, RED, RED], FIVE_DUELS),
      comeback([0, 1], [2, 1], 'duels'),
    ],
    ['blue’s: its number first', series([RED, BLUE, BLUE]), comeback([0, 1], [2, 1], 'rounds')],
    [
      'no: never behind, though its last round was won on the last hit',
      series([RED, BLUE, RED]),
      null,
    ],
    ['no: two rounds to none', series([RED, RED]), null],
    ['no: the last duel lost by the winner', series([RED, RED, BLUE], { plan: THREE_DUELS }), null],
    [
      'no: a winner put by hand, with fewer rounds',
      series([BLUE, RED, BLUE], { winnerSideId: LEA }),
      null,
    ],
  ]);
});

const NAMES = { red: 'Léa Fontaine', blue: 'Marc Petit' };
const picture = (one: Bout, names = NAMES) => pictureOf(...one, names);

describe('the picture', () => {
  it('has the story and the line', () => {
    const one = bout(COMEBACK, [7, 6]);
    expect(picture(one)).toEqual({
      kind: 'story',
      story: comeback([1, 5], [7, 6]),
      line: one[1][0]!.series,
      rows: [],
    });
  });

  it.each<[string, Bout]>([
    ['a 7–0', bout('r3 r4', [7, 0])],
    ['a draw', bout('r1 b1', [1, 1])],
    ['a bout with only doubles', bout('x x', [0, 0])],
    ['a draw by the doubles', bout('r1 x', [0, 0], { endReason: 'max_doubles_draw' })],
  ])('has the score and the line, for want of a story: %s', (_, one) => {
    expect(picture(one)).toEqual({
      kind: 'score',
      story: null,
      line: one[1][0]!.series,
      rows: [],
    });
  });

  const ALONE = { kind: 'score', story: null, line: null, rows: [] };
  it.each<[string, Bout]>([
    ['given up after its Start, its score kept', bout(COMEBACK, [7, 6], { endReason: 'forfeit' })],
    ['put by hand', bout(COMEBACK, [8, 6], { endReason: 'override' })],
    ['of one hit', bout('r1', [1, 0])],
    ['given up in a series', series([RED, BLUE, RED], { endReason: 'forfeit' })],
  ])('has the score alone: a bout %s', (_, one) => {
    expect(picture(one)).toEqual(ALONE);
  });
});

describe('the picture of a series', () => {
  it('has the line of the last round, when the winner won it', () => {
    const one = series([BLUE, RED, RED]);
    expect(picture(one)).toMatchObject({ kind: 'story', line: one[1][2]!.series, rows: [] });
  });

  const rows: [what: string, one: Bout, rows: Pair[]][] = [
    [
      'the winner lost the last duel',
      series([RED, RED, BLUE], { plan: THREE_DUELS }),
      [
        [2, 1],
        [2, 1],
        [0, 1],
      ],
    ],
    [
      'blue did: its number first',
      series([BLUE, BLUE, RED], { plan: THREE_DUELS }),
      [
        [1, 0],
        [1, 0],
        [1, 2],
      ],
    ],
    [
      'the last duel was won by a ruling, and its line ends behind',
      series([RED, ['b1', [0, 1], 'red', 'duel_lost']], { plan: THREE_DUELS }),
      [
        [2, 1],
        [0, 1],
      ],
    ],
    [
      'nobody fought the last duel',
      series([RED, ['', [0, 0], 'red', 'duel_lost']], { plan: THREE_DUELS }),
      [
        [2, 1],
        [0, 0],
      ],
    ],
    [
      'the last duel was lost by a ruling, by the team ahead in it',
      series([RED, RED, ['r1', [1, 0], 'blue', 'duel_lost']], { plan: THREE_DUELS }),
      [
        [2, 1],
        [2, 1],
        [1, 0],
      ],
    ],
    [
      'a drawn series, red’s number first',
      series([BLUE, RED, LEVEL], { plan: THREE_DUELS }),
      [
        [0, 1],
        [2, 1],
        [1, 1],
      ],
    ],
  ];
  it.each(rows)('has the scores of the rounds: %s', (_, one, expected) => {
    expect(picture(one)).toMatchObject({ line: null, rows: expected });
  });
});

/** The page prints 4–2 and "Rounds 0–0": nothing was won when it stopped. */
const GIVEN_UP_IN_ROUND_1 = series([['r2 b2 r2', [4, 2], null]], {
  endReason: 'forfeit',
  winnerSideId: LEA,
});

describe('a bout given up with something won, and a 0–0 that was fought to its end', () => {
  it.each<[string, Bout, (one: Bout) => object]>([
    [
      'a best of 3 given up at 1–0 in rounds',
      series([RED, ['r2', [2, 0], null]], { endReason: 'forfeit', winnerSideId: LEA }),
      () => ({ line: null, rows: [] }),
    ],
    [
      'one round given up at 0–2',
      bout('b2', [0, 2], { endReason: 'forfeit', winnerSideId: LEA }),
      () => ({ line: null, rows: [] }),
    ],
    ['doubles alone', bout('x x x', [0, 0]), (one) => ({ line: one[1][0]!.series })],
    [
      'doubles alone, ended as a draw',
      bout('x x x', [0, 0], { endReason: 'max_doubles_draw' }),
      (one) => ({ line: one[1][0]!.series }),
    ],
  ])('has a picture: %s', (_, one, holds) => {
    expect(picture(one)).toMatchObject({ kind: 'score', story: null, ...holds(one) });
  });
});

describe('no picture', () => {
  it.each<[string, Bout]>([
    [
      'nobody fought: given up before the Start',
      bout('', [6, 0], { startedAt: null, endReason: 'forfeit' }),
    ],
    [
      'a black card before the Start',
      bout('cb0', [6, 0], { startedAt: null, endReason: 'black_card' }),
    ],
    ['a double loss', bout('r1 x', [0, 0], { endReason: 'max_doubles' })],
    ['a bout the public cannot open', bout(COMEBACK, [7, 6], { hiddenFromPublic: true })],
    ['a live bout', bout(COMEBACK, [7, 6], { status: 'running' })],
    ['a voided bout', bout(COMEBACK, [7, 6], { status: 'voided' })],
    ['given up at 0–0', bout('x', [0, 0], { endReason: 'forfeit', winnerSideId: LEA })],
    ['a best of 3 given up in round 1, at 4–2', GIVEN_UP_IN_ROUND_1],
    [
      'a series of duels given up in its first duel',
      series([['b2', [0, 2], null]], {
        plan: THREE_DUELS,
        endReason: 'black_card',
        winnerSideId: LEA,
      }),
    ],
  ])('%s', (_, one) => {
    expect(picture(one)).toBeNull();
  });

  it('a name the page could not read, on either side', () => {
    const one = bout(COMEBACK, [7, 6]);
    expect(picture(one, { ...NAMES, red: '' })).toBeNull();
    expect(picture(one, { ...NAMES, blue: '' })).toBeNull();
  });
});
