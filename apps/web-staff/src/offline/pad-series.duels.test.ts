/**
 * The pad's series of duels with no network (slice 6, B5): the plan `MatchView` builds once from the
 * bout's own phase, label and copy of the format says when a series ends; `padSeries` builds none.
 *
 * Lyon (red) meets Paris (blue). The Tournament fights 3 duels in its Pools, every one, and 4 in
 * its bracket, stopped when decided; each duel is one round, first to 5. In each case a best-of of
 * the same count (`bestOfPlan`, what the pad read before) answers otherwise.
 */
import { bestOfPlan } from '@myclash/types';
import { describe, expect, it } from 'vitest';
import { padSeries } from './pad-series';
import { ROUND_1, bout, closedRound, end, hit } from './pad-series.fixtures';
import {
  BRACKET_BOUT,
  DUELS,
  POOL_BOUT,
  duelBout,
  duelsFormat,
  wonOnTablet,
} from './pad-series.duels.fixtures';

const RED_RED = wonOnTablet(['red', 'red']);
const LEVEL_OF_4 = wonOnTablet(['red', 'red', 'blue', 'blue']);

describe('a Pool fights every duel (ruling 1240)', () => {
  it('2–0 of 3 on the tablet: the break of duel 2, not decided', () => {
    const series = padSeries(duelBout(POOL_BOUT, DUELS, RED_RED));

    expect(series).toMatchObject({ round: 2, redRoundWins: 2, by: 'tablet' });
    expect(series.awaitingStart).toBe(true);
    expect(series.decided).toBeNull();
    // A best-of-3 of the same rows is decided: the plan, not the count, says otherwise.
    expect(padSeries(bout({ ...RED_RED, plan: bestOfPlan(3) })).decided).toEqual({
      winnerColor: 'red',
    });
  });

  it('2–0 of 3 on the server’s row: the break, not decided', () => {
    const server = {
      ...ROUND_1,
      currentRound: 2,
      awaitingRoundAdvance: true,
      roundsJson: [closedRound(1, 5, 0), closedRound(2, 5, 0)],
    };

    const series = padSeries(duelBout(POOL_BOUT, DUELS, { server }));

    expect(series).toMatchObject({ awaitingStart: true, decided: null, by: 'server' });
  });

  it('the plan comes from the bout’s own phase: the bracket’s plan of 3 stops at 2–0', () => {
    const sameCounts = duelsFormat(3, 3);
    const asBracket = { ...POOL_BOUT, phaseType: 'single_elim' as const };

    expect(padSeries(duelBout(POOL_BOUT, sameCounts, RED_RED)).decided).toBeNull();
    expect(padSeries(duelBout(asBracket, sameCounts, RED_RED)).decided).toEqual({
      winnerColor: 'red',
    });
  });
});

describe('a bracket stops when decided, and a level series gets an extra duel (ruling 1241)', () => {
  it('2–0 of 4: not decided, the break of duel 2', () => {
    const series = padSeries(duelBout(BRACKET_BOUT, DUELS, RED_RED));

    expect(series).toMatchObject({ awaitingStart: true, decided: null });
    // A best-of-4 needs 3 round wins too, so the case that differs is 2–2.
  });

  it('2–2 of 4: the break before the extra duel, not a draw', () => {
    const series = padSeries(duelBout(BRACKET_BOUT, DUELS, LEVEL_OF_4));

    expect(series).toMatchObject({ round: 4, redRoundWins: 2, blueRoundWins: 2 });
    expect(series.awaitingStart).toBe(true);
    expect(series.decided).toBeNull();
    expect(padSeries(bout({ ...LEVEL_OF_4, plan: bestOfPlan(4) })).decided).toEqual({
      winnerColor: null,
    });
  });

  // Review B5, Minor 6: the Final counts its own duels. The bracket fights 5, the Final 3: the pad
  // reads the count of the bout's label, so 2–0 of 3 is decided there (2–0 of 5 is not). The
  // summary's `bestOf` is 5, a count that differs from the Final's (the server's summary sends the
  // Final's own count; review B7, Minor 5; review B9, Minor 5): a pad that read it (a best-of-5
  // needs 3 wins), or the bracket's count, would not decide. A bracket of 4 could not tell: a
  // best-of-4 is won at 2–0 too.
  it('a Final of 3 duels in a bracket of 5: 2–0 decides it', () => {
    const teamDuels = { ...duelsFormat(3, 5).teamDuels!, finals: { count: 3, fightAll: false } };
    const final = { bestOf: 5, phaseType: 'single_elim' as const, matchNumberLabel: 'Final' };

    const series = padSeries(duelBout(final, { ...DUELS, teamDuels }, RED_RED));

    expect(series).toMatchObject({ round: 2, redRoundWins: 2, awaitingStart: false });
    expect(series.decided).toEqual({ winnerColor: 'red' });
  });

  it('the extra duel to Paris: decided, for Paris', () => {
    const rows = wonOnTablet(['red', 'red', 'blue', 'blue', 'blue']);

    const series = padSeries(duelBout(BRACKET_BOUT, DUELS, rows));

    expect(series).toMatchObject({ round: 5, awaitingStart: false });
    expect(series.decided).toEqual({ winnerColor: 'blue' });
  });
});

describe('a bout of one duel runs as a series (a best-of of 1 is a single fight)', () => {
  const ONE = { bestOf: 1, phaseType: 'single_elim' as const, matchNumberLabel: 'SF1' };
  const oneDuel = duelsFormat(3, 1);

  it('its duel open: round 1, nothing closed', () => {
    const series = padSeries(duelBout(ONE, oneDuel, { queued: [hit('red', 2, 1)] }));

    expect(series).toMatchObject({ round: 1, closed: [], awaitingStart: false, decided: null });
  });

  it('its duel closed: decided after its round, as a round the tablet closed', () => {
    const series = padSeries(duelBout(ONE, oneDuel, { queued: [hit('red', 5, 1)] }));

    expect(series.closed).toEqual([
      { round: 1, redScore: 5, blueScore: 0, winnerColor: 'red', by: 'tablet' },
    ]);
    expect(series.decided).toEqual({ winnerColor: 'red' });
    // The single fight: never closed here, the clock ends it.
    expect(padSeries(bout({ bestOf: 1, queued: [hit('red', 5, 1)] }))).toMatchObject({
      closed: [],
      decided: null,
    });
  });

  it('"End round" on its duel closes it, for the leader', () => {
    const rows = { queued: [hit('red', 2, 1)], roundPresses: [end(1, 2, 0)] };

    expect(padSeries(duelBout(ONE, oneDuel, rows)).decided).toEqual({ winnerColor: 'red' });
  });
});

// Call 45: the bout read whose summary failed has no phase (`bout-read.ts`), while its copy holds
// the duels. The tablet must not stop a Pool early nor open an extra duel: the server decides.
describe('a duel bout read with no phase', () => {
  const NO_PHASE = { bestOf: 1, phaseType: null, matchNumberLabel: 'L1-P1-M2' };

  it('2–0 of a Pool’s 3: the break of duel 2, not decided', () => {
    const series = padSeries(duelBout(NO_PHASE, DUELS, RED_RED));

    expect(series).toMatchObject({ awaitingStart: true, decided: null });
  });

  it('2–2 at the bracket’s count of 4: no extra duel is offered', () => {
    const series = padSeries(duelBout(NO_PHASE, DUELS, LEVEL_OF_4));

    expect(series).toMatchObject({ awaitingStart: false, decided: { winnerColor: null } });
    // `seriesPlan` with no phase reads the bracket's plan, which offers the extra duel.
    const asBracket = { ...NO_PHASE, phaseType: 'single_elim' as const };
    expect(padSeries(duelBout(asBracket, DUELS, LEVEL_OF_4)).awaitingStart).toBe(true);
  });
});

describe('the server’s closed rounds are read by the one reader of a stored row', () => {
  // The expected rows are the old `serverRounds`' answer (before `closedDuelsOf` took its parse),
  // written out: a damaged row left out, a missing score 0, a winner of another value none, sorted.
  it('reads the rows as the pad did before the move, with who closed them and "on time"', () => {
    const raw = [
      { ...closedRound(3, 2, 5), endReason: 'first_to_points' },
      { round: 'x', redScore: 5 },
      null,
      { round: 1, redScore: 4, winnerColor: 'green', endReason: 'time_limit' },
      { round: 2, redScore: 3, blueScore: 3, winnerColor: 'blue', endReason: 'duel_lost' },
      { round: 4, redScore: 5, blueScore: 1, winnerColor: 'red' },
    ];
    const server = { ...ROUND_1, currentRound: 5, roundsJson: raw };

    const closed = padSeries(duelBout(BRACKET_BOUT, duelsFormat(3, 5), { server })).closed;

    expect(closed).toEqual([
      { round: 1, redScore: 4, blueScore: 0, winnerColor: null, by: 'server', onTime: true },
      { round: 2, redScore: 3, blueScore: 3, winnerColor: 'blue', by: 'server', onTime: true },
      { round: 3, redScore: 2, blueScore: 5, winnerColor: 'blue', by: 'server' },
      { round: 4, redScore: 5, blueScore: 1, winnerColor: 'red', by: 'server', onTime: true },
    ]);
  });
});
