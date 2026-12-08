/**
 * "Duel lost" on the pad's series (slice 6 B4; rulings 1243, 1310; call 12; correction 7): an
 * "End round" that names who lost closes the duel on the tablet with no network, its score the
 * board it was pressed on, the other team its winner (nobody for both), closed by the official
 * (`onTime`: never reopened). Then the server's row with the reason `duel_lost` says the same.
 *
 * Lyon (red) against Paris (blue), three duels; duel 1 went to Lyon 5–2. In duel 2 Ben (Lyon) is
 * hurt at 3–3.
 */
import { describe, expect, it } from 'vitest';
import type { OutboxEntry } from './db';
import { padSeries } from './pad-series';
import { ROUND_1, bout, closedRound, end, hit } from './pad-series.fixtures';

/** The server's row in duel 2: duel 1 closed 5–2 to Lyon, duel 2 open. */
const DUEL_2_OPEN = {
  ...ROUND_1,
  currentRound: 2,
  roundsJson: [closedRound(1, 5, 2)],
};

/** A queued "Duel lost" of duel `round`, pressed on `red`–`blue`. */
const lostEnd = (round: number, red: number, blue: number, lost: OutboxEntry['lost']) => ({
  ...end(round, red, blue),
  lost,
});

describe('a duel lost on the tablet, with no network', () => {
  it('Ben hurt at 3–3: duel 2 closes 3–3 to Paris, by the official, not confirmed', () => {
    const series = padSeries(
      bout({
        server: DUEL_2_OPEN,
        queued: [hit('red', 3, 2), hit('blue', 3, 2)],
        roundPresses: [lostEnd(2, 3, 3, 'red')],
      }),
    );

    expect(series.closed.find((round) => round.round === 2)).toEqual({
      round: 2,
      redScore: 3,
      blueScore: 3,
      winnerColor: 'blue',
      by: 'tablet',
      onTime: true,
    });
    // 1–1 in duels: the series goes on.
    expect(series).toMatchObject({ redRoundWins: 1, blueRoundWins: 1, decided: null });
  });

  it('then the server agrees: its row closes duel 2 with the reason `duel_lost`', () => {
    const server = {
      ...DUEL_2_OPEN,
      awaitingRoundAdvance: true,
      roundsJson: [
        closedRound(1, 5, 2),
        { ...closedRound(2, 3, 3), winnerColor: 'blue', endReason: 'duel_lost' },
      ],
    };

    const series = padSeries(bout({ server }));

    expect(series.closed.find((round) => round.round === 2)).toEqual({
      round: 2,
      redScore: 3,
      blueScore: 3,
      winnerColor: 'blue',
      by: 'server',
      onTime: true,
    });
  });

  it('both teams lost at 2–1: nobody wins the duel, not the leader', () => {
    const series = padSeries(
      bout({
        server: DUEL_2_OPEN,
        queued: [hit('red', 2, 2), hit('blue', 1, 2)],
        roundPresses: [lostEnd(2, 2, 1, 'both')],
      }),
    );

    expect(series.closed.find((round) => round.round === 2)).toMatchObject({
      redScore: 2,
      blueScore: 1,
      winnerColor: null,
      onTime: true,
    });
  });

  it('an "End round" with no loss is as before: the leader wins, not closed by the official', () => {
    const series = padSeries(
      bout({
        server: DUEL_2_OPEN,
        queued: [hit('red', 2, 2), hit('blue', 1, 2)],
        roundPresses: [end(2, 2, 1)],
      }),
    );

    const duel2 = series.closed.find((round) => round.round === 2);
    expect(duel2).toEqual({
      round: 2,
      redScore: 2,
      blueScore: 1,
      winnerColor: 'red',
      by: 'tablet',
    });
  });
});
