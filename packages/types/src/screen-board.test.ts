import { describe, expect, it } from 'vitest';
import { boardOf, knownBoardOf, liveBoardOf, scoreIdentityOf } from './screen-board';

/**
 * Call 44. Lyon–Paris in a Pool of 3 duels: duel 2 runs, Paris leads it 4–1, Lyon won duel 1.
 * The row's scores are the running duel's; its round wins are the duels won.
 */
const RUNNING = {
  redScore: 1,
  blueScore: 4,
  redRoundWins: 1,
  blueRoundWins: 0,
  duels: true,
  status: 'running',
  currentRound: 2,
  duelCount: 3,
};

describe('boardOf', () => {
  it('a duel bout: its duels won, never the last duel', () => {
    expect(boardOf({ ...RUNNING, redScore: 5, blueScore: 4 })).toEqual({ red: 1, blue: 0 });
    expect(boardOf({ ...RUNNING, redRoundWins: null, blueRoundWins: 2 })).toEqual({
      red: 0,
      blue: 2,
    });
  });

  it('any other bout, and an API of before 6b (no flag): its scores', () => {
    expect(boardOf({ ...RUNNING, duels: false })).toEqual({ red: 1, blue: 4 });
    expect(boardOf({ redScore: 5, blueScore: 4, redRoundWins: 2, blueRoundWins: 1 })).toEqual({
      red: 5,
      blue: 4,
    });
  });
});

// Closing review 6b, 3 M2: the one owner of "unknown score → dash, else `boardOf`" (the bracket
// card, the public Pool list, the referee page).
describe('knownBoardOf', () => {
  it('null while either score is unknown: the screen prints its dash', () => {
    expect(knownBoardOf({ ...RUNNING, redScore: null })).toBeNull();
    expect(knownBoardOf({ ...RUNNING, blueScore: null })).toBeNull();
    expect(knownBoardOf({ ...RUNNING, duels: false, redScore: null, blueScore: null })).toBeNull();
  });

  it('else `boardOf`: a duel bout’s duels won, any other bout’s scores', () => {
    expect(knownBoardOf(RUNNING)).toEqual({ red: 1, blue: 0 });
    expect(knownBoardOf({ ...RUNNING, duels: false })).toEqual({ red: 1, blue: 4 });
  });
});

// Ruling 1814: a number ticks only while it counts the same thing.
describe('scoreIdentityOf', () => {
  const identity = (more: Partial<typeof RUNNING> = {}, boutId = 'bout-1') =>
    scoreIdentityOf(boutId, liveBoardOf({ ...RUNNING, ...more }));

  it('another duel and another bout count another thing', () => {
    expect(identity({ currentRound: 1 })).not.toBe(identity({ currentRound: 2 }));
    expect(identity({}, 'bout-1')).not.toBe(identity({}, 'bout-2'));
  });

  it('a duel bout that ends goes from points to duels won: another thing', () => {
    expect(identity({ status: 'completed' })).not.toBe(identity());
  });

  it('a pause in the same duel, and another score, count the same thing', () => {
    expect(identity({ status: 'paused' })).toBe(identity());
    expect(identity({ redScore: 2 })).toBe(identity());
  });
});

describe('liveBoardOf', () => {
  it('a running duel bout: the running duel’s points, the pill, the leader by duels won', () => {
    expect(liveBoardOf(RUNNING)).toEqual({
      red: 1,
      blue: 4,
      pill: { current: 2, total: 3, red: 1, blue: 0 },
      leader: 'red',
    });
  });

  it('a paused duel bout too; past the count, the pill says the extra duel’s number', () => {
    const extra = { ...RUNNING, status: 'paused', currentRound: 4, redRoundWins: 1 };
    expect(liveBoardOf({ ...extra, blueRoundWins: 1 }).pill).toEqual({
      current: 4,
      total: 3,
      red: 1,
      blue: 1,
    });
    expect(liveBoardOf({ ...extra, blueRoundWins: 1 }).leader).toBeNull();
  });

  it('a finished duel bout: its duels won, no pill', () => {
    const done = { ...RUNNING, status: 'completed', redScore: 5, blueScore: 4, blueRoundWins: 2 };
    expect(liveBoardOf(done)).toEqual({ red: 1, blue: 2, pill: null, leader: 'blue' });
    expect(liveBoardOf({ ...done, status: 'scheduled' }).pill).toBeNull();
  });

  it('a running duel bout whose reader sends no count: read as finished, no pill', () => {
    expect(liveBoardOf({ ...RUNNING, duelCount: null })).toEqual({
      red: 1,
      blue: 0,
      pill: null,
      leader: 'red',
    });
  });

  it('any other bout: its scores and the leader by points, as before 6b', () => {
    expect(liveBoardOf({ ...RUNNING, duels: false })).toEqual({
      red: 1,
      blue: 4,
      pill: null,
      leader: 'blue',
    });
    const level = { redScore: 3, blueScore: 3, status: 'running' };
    expect(liveBoardOf({ ...level, currentRound: null, duelCount: null }).leader).toBeNull();
  });

  // Review B8 I3: a reader that forgets the current duel or the count would draw "Duel 1" or a
  // running bout as finished, with no trace. Both are required: leaving one out does not compile.
  it('a reader must say the current duel and the count (null when it has none)', () => {
    const { currentRound, duelCount, ...noCurrent } = RUNNING;
    const { duelCount: _count, ...noCount } = RUNNING;
    // @ts-expect-error currentRound is required
    expect(liveBoardOf({ ...noCurrent, duelCount }).pill?.current).toBe(1);
    // @ts-expect-error duelCount is required
    expect(liveBoardOf(noCount).pill).toBeNull();
    expect(liveBoardOf({ ...noCurrent, currentRound, duelCount }).pill?.current).toBe(2);
  });
});
