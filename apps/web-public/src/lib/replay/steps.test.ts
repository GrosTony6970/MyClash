import { DEFAULT_MATCH_FORMAT_CONFIG, type MatchFormatConfig } from '@myclash/types';
import { describe, expect, it } from 'vitest';
import type { FoughtRound } from './bout-rounds';
import { bout, MARC, series, THREE_DUELS } from './bouts.fixtures';
import { beatOf, replayStepsOf, type FinishedBout, type ReplayStep } from './steps';

/** The steps of a replay, and which bouts play (rulings 1954 to 1957, 1966, 1971; the design's tests 3 to 6). */
type Bout = [FinishedBout, readonly FoughtRound[]];

/** Each step in a word: "3: 2-1" is hit 3, "R1 1-0" the rest after round 1 on one round won. */
const said = (steps: ReplayStep[] | null) =>
  steps?.map((step) =>
    step.kind === 'rest'
      ? `R${step.round} ${step.wins.join('-')}`
      : `${step.number}: ${step.red}-${step.blue}`,
  );
const play = (one: Bout) => said(replayStepsOf(...one));

/** Red wins 7–6 after 1–5. Hit 7 is a double. */
const COMEBACK = 'b2 r1 b1 b2 r1 r2 x r1 b1 r2';

const counts = (over: Partial<MatchFormatConfig>) => ({
  matchFormat: { ...DEFAULT_MATCH_FORMAT_CONFIG, ...over },
});
const DOWN = counts({ scoringDirection: 'reverse_zero_loses', pointCap: 5 });

describe('the steps of a bout of one round', () => {
  it('are its start, then one for each of its 10 events, the last on the printed score', () => {
    const steps = replayStepsOf(...bout(COMEBACK, [7, 6]))!;
    expect(steps).toHaveLength(11);
    expect(steps[0]).toEqual({
      kind: 'point',
      round: 1,
      number: 0,
      red: 0,
      blue: 0,
      wins: [0, 0],
    });
    expect(steps[4]).toMatchObject({ number: 4, red: 1, blue: 5 });
    // The double is a step, and moves nothing.
    expect(said(steps.slice(6, 8))).toEqual(['6: 4-5', '7: 4-5']);
    expect(steps.at(-1)).toMatchObject({ number: 10, red: 7, blue: 6, wins: [0, 0] });
  });

  const cases: [what: string, one: Bout, steps: string[]][] = [
    ['a card on points', bout('r2 cr1 b1', [1, 1]), ['0: 0-0', '1: 2-0', '2: 1-0', '3: 1-1']],
    ['an afterblow that both score', bout('r2/1 b1', [2, 2]), ['0: 0-0', '1: 2-1', '2: 2-2']],
    ['an afterblow netted to nothing', bout('r0/0 b1', [0, 1]), ['0: 0-0', '1: 0-0', '2: 0-1']],
    ['a halt with no exchange', bout('r1 n b1', [1, 1]), ['0: 0-0', '1: 1-0', '2: 1-0', '3: 1-1']],
    [
      'a hit and a card at one time',
      bout('r1 +cb1 r1', [2, -1]),
      ['0: 0-0', '1: 1-0', '2: 1--1', '3: 2--1'],
    ],
    ['a bout that counts down', bout('r1 b2', [3, 4], DOWN), ['0: 5-5', '1: 5-4', '2: 3-4']],
    ['only doubles', bout('x x', [0, 0], { winnerSideId: null }), ['0: 0-0', '1: 0-0', '2: 0-0']],
    [
      'a bout its doubles ended, and a card after the last one',
      bout('r2 x cb1', [0, -1], { endReason: 'max_doubles_draw', winnerSideId: null }),
      ['0: 0-0', '1: 2-0', '2: 0-0', '3: 0--1'],
    ],
    [
      'a winner on the lower score',
      bout('r2 b1', [2, 1], { winnerSideId: MARC }),
      ['0: 0-0', '1: 2-0', '2: 2-1'],
    ],
  ];
  it.each(cases)('%s', (_, one, steps) => {
    expect(play(one)).toEqual(steps);
  });
});

describe('the steps of a series', () => {
  const ROUNDS = [
    ['r1 b1 r1', [2, 1], 'red'],
    ['b2', [0, 2], 'blue'],
    ['r2', [2, 0], 'red'],
  ] as const;

  it('a best of 3 won 2–1 plays three rounds, once each, with two rests', () => {
    const steps = replayStepsOf(...series(ROUNDS))!;
    expect(said(steps)).toEqual([
      '0: 0-0',
      '1: 1-0',
      '2: 1-1',
      '3: 2-1',
      'R1 1-0',
      '0: 0-0',
      '4: 0-2',
      'R2 1-1',
      '0: 0-0',
      '5: 2-0',
    ]);
    // A round's win is counted in its rest. The last hit has no rest after it: it counts the last win.
    expect(steps.map(({ round, wins }) => `${round} ${wins.join('-')}`)).toEqual([
      ...Array<string>(4).fill('1 0-0'),
      '1 1-0',
      ...Array<string>(2).fill('2 1-0'),
      '2 1-1',
      '3 1-1',
      '3 2-1',
    ]);
  });

  it('a last round with no hit, in a best of 3, is one start that counts the last win', () => {
    const steps = replayStepsOf(...series([ROUNDS[0], ROUNDS[1], ['', [0, 0], 'red', null]]))!;
    expect(said(steps)?.slice(-2)).toEqual(['R2 1-1', '0: 0-0']);
    expect(steps.at(-1)).toMatchObject({ kind: 'point', round: 3, wins: [2, 1] });
  });

  it('a series of duels ends with one more rest, on the duels won', () => {
    const steps = replayStepsOf(...series(ROUNDS, { plan: THREE_DUELS }))!;
    expect(said(steps)?.slice(-3)).toEqual(['0: 0-0', '5: 2-0', 'R3 2-1']);
    // The last hit leaves the count to that rest.
    expect(steps.at(-2)).toMatchObject({ kind: 'point', wins: [1, 1] });
  });

  it('a duel that nobody fought is its start and its rest', () => {
    const duels = series(
      [
        ['', [0, 0], 'blue', 'duel_lost'],
        ['b1 b1', [0, 2], 'blue'],
      ],
      { plan: { ...THREE_DUELS, rounds: 2 } },
    );
    expect(play(duels)).toEqual(['0: 0-0', 'R1 0-1', '0: 0-0', '1: 0-1', '2: 0-2', 'R2 0-2']);
  });
});

describe('can it play?', () => {
  const yes: Bout = bout('r1 b1 r1', [2, 1]);
  it('yes: a completed bout that the public can open', () => {
    expect(play(yes)).toHaveLength(4);
  });

  const TWO = [
    ['r1', [1, 0], 'red'],
    ['r1', [1, 0], 'red'],
  ] as const;
  it('yes: a series whose rounds all end on their score', () => {
    expect(play(series(TWO))).toHaveLength(5);
  });

  const no: [what: string, one: Bout][] = [
    ['a running bout', bout('r1 b1 r1', [2, 1], { status: 'running' })],
    ['a paused bout', bout('r1 b1 r1', [2, 1], { status: 'paused' })],
    ['a voided bout', bout('r1 b1 r1', [2, 1], { status: 'voided' })],
    ['a bout the public cannot open', bout('r1 b1 r1', [2, 1], { hiddenFromPublic: true })],
    ['a result put by hand', bout('r1 b1 r1', [5, 1], { endReason: 'override' })],
    ['a bout given up, its score kept', bout('r1 b1 r1', [2, 1], { endReason: 'forfeit' })],
    ['a black card, the score kept', bout('r1 b1 r1', [2, 1], { endReason: 'black_card' })],
    ['one hit', bout('r1', [1, 0])],
    ['no hit', bout('', [0, 0])],
    [
      'a round whose sheet and snapshot disagree, though the last one is right',
      series([['r1 r1', [1, 0], 'red'], TWO[1]]),
    ],
    ['rounds that do not add up to the rounds won', series(TWO, { redRoundWins: 1 })],
    ['a loser with a round that no snapshot holds', series(TWO, { blueRoundWins: 1 })],
  ];
  it.each(no)('no: %s', (_, one) => {
    expect(replayStepsOf(...one)).toBeNull();
  });

  it('no: a live bout, of which the page works out no round', () => {
    expect(replayStepsOf(bout('r1 b1', [1, 1], { status: 'running' })[0], [])).toBeNull();
  });
});

describe('the beat', () => {
  const hits = (count: number) => replayStepsOf(...bout('x '.repeat(count), [0, 0]))!;
  /** What the replay lasts, in seconds: each step for its beats, a rest for one and a half. */
  const lasts = (steps: ReplayStep[]) =>
    (steps.reduce((sum, { kind }) => sum + (kind === 'rest' ? 1.5 : 1), 0) * beatOf(steps)) / 1000;

  it('is 800 ms, so 10 hits take between 8 and 9 seconds', () => {
    expect(beatOf(hits(10))).toBe(800);
    expect(lasts(hits(10))).toBeCloseTo(8.8);
  });

  it('is shorter in a long bout: 17 hits have the full beat, 18 have less, and 40 or 90 take 15 seconds', () => {
    expect(beatOf(hits(17))).toBe(800);
    expect(beatOf(hits(18))).toBeLessThan(800);
    for (const count of [40, 90]) expect(lasts(hits(count))).toBeCloseTo(15);
  });

  it('counts the rests: with them too, a long series takes 15 seconds', () => {
    const long = series([
      ['r1 '.repeat(12), [12, 0], 'red'],
      ['b1 '.repeat(12), [0, 12], 'blue'],
      ['r1 '.repeat(12), [12, 0], 'red'],
    ]);
    expect(beatOf(replayStepsOf(...long)!)).toBeCloseTo(15000 / 42);
  });
});
