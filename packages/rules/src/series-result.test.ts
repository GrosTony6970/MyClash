/**
 * When a best-of series is finished, and who won it.
 *
 * The win target used to be the only way out, which left a series that could
 * not reach it running forever: a round nobody won counts for neither side, so
 * the round number climbed past `bestOf` with nothing to stop it and the pad
 * read "Round 4/3". These are the two ways a series ends.
 *
 * A series of duels (slice 6) adds the plan: fight all, stop when decided, and
 * the extra duel of a level bracket series. A best-of bout gives the answers it
 * gave before the plan existed: the pin below holds it against a frozen copy.
 */
import { describe, expect, it } from 'vitest';
import {
  bestOfPlan,
  roundWinTarget,
  runsRounds,
  seriesPlan,
  seriesResult,
  type MatchFormatConfig,
  type PhaseType,
} from './index';

const RED = { winnerColor: 'red' as const };
const BLUE = { winnerColor: 'blue' as const };
const DRAWN = { winnerColor: null };

describe('seriesResult', () => {
  it('clinches on the win target, before the rounds run out', () => {
    expect(seriesResult([RED, RED], bestOfPlan(3))).toEqual({
      over: true,
      winnerColor: 'red',
      roundsSpent: false,
    });
    // One round short of it.
    expect(seriesResult([RED, BLUE], bestOfPlan(3))).toMatchObject({
      over: false,
      roundsSpent: false,
    });
  });

  it('ends a series whose rounds are spent, to whoever leads on ROUND WINS', () => {
    // Red won one and the ceiling drew the other two. Red never reached 2, and
    // this is the series that used to run to round 4, then 5, then 6.
    expect(seriesResult([RED, DRAWN, DRAWN], bestOfPlan(3))).toEqual({
      over: true,
      winnerColor: 'red',
      roundsSpent: true,
    });
  });

  it('calls a spent series LEVEL on round wins a drawn series', () => {
    expect(seriesResult([RED, BLUE, DRAWN], bestOfPlan(3))).toEqual({
      over: true,
      winnerColor: null,
      roundsSpent: true,
    });
    expect(seriesResult([DRAWN, DRAWN, DRAWN], bestOfPlan(3))).toEqual({
      over: true,
      winnerColor: null,
      roundsSpent: true,
    });
  });

  it('keeps a series with rounds left open, even with a leader', () => {
    // The bound is on ROUNDS, not on the tally: red leads 1-0 but round 3 is
    // still owed, and it may take the series to 1-1.
    expect(seriesResult([RED, DRAWN], bestOfPlan(3))).toMatchObject({
      over: false,
      roundsSpent: false,
    });
  });

  it('cannot spend the rounds of a series that no drawn round can reach', () => {
    // `bestOf` is odd, so with every round won the target is always reached by
    // round N — `roundsSpent` is unreachable in a phase that cannot draw a
    // round, which is what bounds a bracket series to its own length.
    expect(seriesResult([RED, BLUE, RED], bestOfPlan(3))).toEqual({
      over: true,
      winnerColor: 'red',
      roundsSpent: false,
    });
    expect(seriesResult([RED, BLUE, RED, BLUE, BLUE], bestOfPlan(5))).toMatchObject({
      winnerColor: 'blue',
      roundsSpent: false,
    });
  });

  it('agrees with roundWinTarget on a single-round match', () => {
    expect(roundWinTarget(1)).toBe(1);
    expect(seriesResult([RED], bestOfPlan(1))).toEqual({
      over: true,
      winnerColor: 'red',
      roundsSpent: false,
    });
    // A single round nobody won: spent, and drawn.
    expect(seriesResult([DRAWN], bestOfPlan(1))).toEqual({
      over: true,
      winnerColor: null,
      roundsSpent: true,
    });
  });

  it('is not over before any round has closed', () => {
    expect(seriesResult([], bestOfPlan(3))).toEqual({
      over: false,
      winnerColor: null,
      roundsSpent: false,
    });
  });
});

/** `seriesResult` as it was at `2448dc42c`, before the plan: frozen here, never imported. */
function oldSeriesResult(
  closedRounds: ReadonlyArray<{ winnerColor: 'red' | 'blue' | null }>,
  bestOf: number,
) {
  const redScore = closedRounds.filter((r) => r.winnerColor === 'red').length;
  const blueScore = closedRounds.filter((r) => r.winnerColor === 'blue').length;
  const target = Math.ceil(Math.max(1, bestOf) / 2);
  const clinched = redScore >= target || blueScore >= target;
  const roundsSpent = !clinched && closedRounds.length >= Math.max(1, bestOf);
  const winnerColor = redScore > blueScore ? 'red' : blueScore > redScore ? 'blue' : null;
  return { over: clinched || roundsSpent, winnerColor, roundsSpent };
}

describe('seriesResult on a best-of bout: the answer of before the plan (the anti-goal)', () => {
  it('gives the old answer for every odd N and every tally up to N + 1 rounds', () => {
    let compared = 0;
    for (let n = 1; n <= 15; n += 2) {
      for (let red = 0; red <= n + 1; red++) {
        for (let blue = 0; red + blue <= n + 1; blue++) {
          for (let drawn = 0; red + blue + drawn <= n + 1; drawn++) {
            const rounds = [
              ...Array<typeof RED>(red).fill(RED),
              ...Array<typeof BLUE>(blue).fill(BLUE),
              ...Array<typeof DRAWN>(drawn).fill(DRAWN),
            ];
            const { over, winnerColor, roundsSpent } = seriesResult(rounds, bestOfPlan(n));
            expect({ n, red, blue, drawn, over, winnerColor, roundsSpent }).toEqual({
              n,
              red,
              blue,
              drawn,
              ...oldSeriesResult(rounds, n),
            });
            compared++;
          }
        }
      }
    }
    // Every tally of every odd N from 1 to 15: the loops above ran, and ran whole.
    expect(compared).toBe(2684);
  });
});

/** The duels of one Tournament: `count` per phase; the Pools fight all, the bracket stops. */
const duelsFormat = (count: number, fightAll = { pool: true, bracket: false, finals: false }) =>
  ({
    bestOf: { pool: 1, bracket: 1, finals: 1 },
    teamDuels: {
      pool: { count, fightAll: fightAll.pool },
      bracket: { count, fightAll: fightAll.bracket },
      finals: { count, fightAll: fightAll.finals },
    },
  }) as MatchFormatConfig;

const POOL = { phaseType: 'pool' as PhaseType, matchNumberLabel: 'L1-P1-M01' };
const BRACKET = { phaseType: 'single_elim' as PhaseType, matchNumberLabel: 'SF1' };
const FINAL = { phaseType: 'single_elim' as PhaseType, matchNumberLabel: 'Final' };

const poolDuels = (count: number) => seriesPlan(POOL, duelsFormat(count));
const bracketDuels = (count: number, fightAll = false) =>
  seriesPlan(BRACKET, duelsFormat(count, { pool: true, bracket: fightAll, finals: false }));

describe('seriesResult on a series of duels (rulings 1238, 1240, 1241)', () => {
  it('fights every duel of a Pool: 2–0 of 3 is not over (a best-of of 3 was)', () => {
    expect(seriesResult([RED, RED], poolDuels(3))).toEqual({
      over: false,
      winnerColor: 'red',
      roundsSpent: false,
    });
    expect(seriesResult([RED, RED, BLUE], poolDuels(3))).toEqual({
      over: true,
      winnerColor: 'red',
      roundsSpent: true,
    });
  });

  it('draws a Pool series of 4 duels at 2–2: no extra duel in a Pool', () => {
    expect(seriesResult([RED, BLUE, RED, BLUE], poolDuels(4))).toEqual({
      over: true,
      winnerColor: null,
      roundsSpent: true,
    });
  });

  it('stops a bracket series when decided: 2–0 of 4 is not, 3–0 is', () => {
    expect(seriesResult([RED, RED], bracketDuels(4))).toMatchObject({ over: false });
    expect(seriesResult([RED, RED, RED], bracketDuels(4))).toEqual({
      over: true,
      winnerColor: 'red',
      roundsSpent: false,
    });
  });

  it('calls 2–0 after a drawn duel 3 of 4 decided: one duel left cannot level it', () => {
    // A best-of target of 2 of 4 would have ended it at 2–0; a target of 3 would wait.
    expect(seriesResult([RED, RED, DRAWN], bracketDuels(4))).toEqual({
      over: true,
      winnerColor: 'red',
      roundsSpent: false,
    });
  });

  it('holds a level bracket series open for the extra duel, then ends on it', () => {
    const level = [RED, BLUE, RED, BLUE];
    expect(seriesResult(level, bracketDuels(4))).toEqual({
      over: false,
      winnerColor: null,
      roundsSpent: false,
    });
    expect(seriesResult([...level, BLUE], bracketDuels(4))).toEqual({
      over: true,
      winnerColor: 'blue',
      roundsSpent: false,
    });
    // A drawn extra duel draws the series (Named): spent, never "clinched" by nobody.
    expect(seriesResult([...level, DRAWN], bracketDuels(4))).toEqual({
      over: true,
      winnerColor: null,
      roundsSpent: true,
    });
  });

  it('fights every duel of a bracket set to "fight all": 2–0 of 3 waits, 2–1 ends', () => {
    expect(seriesResult([RED, RED], bracketDuels(3, true))).toMatchObject({ over: false });
    expect(seriesResult([RED, RED, BLUE], bracketDuels(3, true))).toEqual({
      over: true,
      winnerColor: 'red',
      roundsSpent: true,
    });
  });
});

describe('seriesPlan and runsRounds', () => {
  it('is the best-of of the phase when the format holds no duels', () => {
    const format = { bestOf: { pool: 1, bracket: 3, finals: 5 } } as MatchFormatConfig;
    expect(seriesPlan(POOL, format)).toEqual(bestOfPlan(1));
    expect(seriesPlan(BRACKET, format)).toEqual(bestOfPlan(3));
    expect(seriesPlan(FINAL, format)).toEqual(bestOfPlan(5));
  });

  it('reads the Pool, the bracket and the finals from the duels key, an extra duel past the Pool', () => {
    const format = {
      bestOf: { pool: 1, bracket: 1, finals: 1 },
      teamDuels: {
        pool: { count: 3, fightAll: true },
        bracket: { count: 4, fightAll: false },
        finals: { count: 5, fightAll: true },
      },
    } as MatchFormatConfig;
    expect(seriesPlan(POOL, format)).toEqual({
      rounds: 3,
      fightAll: true,
      extra: false,
      duels: true,
    });
    expect(seriesPlan(BRACKET, format)).toEqual({
      rounds: 4,
      fightAll: false,
      extra: true,
      duels: true,
    });
    expect(seriesPlan(FINAL, format)).toEqual({
      rounds: 5,
      fightAll: true,
      extra: true,
      duels: true,
    });
  });

  it('runs rounds for one duel, never for a best-of of 1', () => {
    expect(runsRounds(poolDuels(1))).toBe(true);
    expect(runsRounds(bestOfPlan(1))).toBe(false);
    expect(runsRounds(bestOfPlan(3))).toBe(true);
  });
});
