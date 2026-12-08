import { describe, expect, it } from 'vitest';
import { boutPoints, duelsWon, seriesPoints } from './series-board';

/**
 * The board of a series of duels (slice 6 plan, calls 19, 24, 25). Lyon (red) meets Paris (blue)
 * in 3 duels: 5–2, 3–5, 5–4. Lyon wins 2 duels to 1, 13 points to 11.
 */
const duel = (round: number, redScore: number, blueScore: number) => ({
  round,
  redScore,
  blueScore,
  winnerColor: redScore > blueScore ? 'red' : 'blue',
  endReason: 'time_limit',
});
const FOUGHT = [duel(1, 5, 2), duel(2, 3, 5), duel(3, 5, 4)];
/** The bout as its last duel left it: the row holds duel 3's score. */
const COMPLETED = { red_score: 5, blue_score: 4, current_round: 3, rounds_json: FOUGHT };
/** Two duels closed, 8–7, at the break before duel 3. */
const AT_THE_BREAK = { current_round: 2, rounds_json: FOUGHT.slice(0, 2) };

describe('seriesPoints', () => {
  it('sums the duels: Lyon 13, Paris 11 (the row holds only duel 3, 5–4)', () => {
    expect(seriesPoints(COMPLETED, null)).toEqual({ red: 13, blue: 11 });
  });

  it('adds the open duel: a whole-Match forfeit in duel 3 wrote its 0–10 there', () => {
    const forfeited = { ...AT_THE_BREAK, current_round: 3, red_score: 0, blue_score: 10 };

    expect(seriesPoints(forfeited, 'fixed_loss')).toEqual({ red: 8, blue: 17 });
    expect(seriesPoints(forfeited, 'keep_current')).toEqual({ red: 8, blue: 17 });
  });

  it('adds a forfeit at the break as a duel of its own: fixed_loss 0–10 reads 8–17', () => {
    const forfeited = { ...AT_THE_BREAK, red_score: 0, blue_score: 10 };

    expect(seriesPoints(forfeited, 'fixed_loss')).toEqual({ red: 8, blue: 17 });
  });

  it('adds nothing at the break under keep_current: the row is duel 2 again, 8–7', () => {
    const kept = { ...AT_THE_BREAK, red_score: 3, blue_score: 5 };

    expect(seriesPoints(kept, 'keep_current')).toEqual({ red: 8, blue: 7 });
  });

  it('adds nothing at a break with no forfeit: the row is the last duel, summed already', () => {
    expect(seriesPoints({ ...AT_THE_BREAK, red_score: 3, blue_score: 5 }, null)).toEqual({
      red: 8,
      blue: 7,
    });
  });

  it('adds nothing for an override, even in an open duel: duel 3 running, 0–10 reads 8–7', () => {
    const overridden = {
      ...AT_THE_BREAK,
      current_round: 3,
      red_score: 0,
      blue_score: 10,
      end_reason: 'override',
    };

    expect(seriesPoints(overridden, null)).toEqual({ red: 8, blue: 7 });
  });

  it('reads a bout nobody started as 0–0', () => {
    expect(seriesPoints({ red_score: 0, blue_score: 0, rounds_json: null }, null)).toEqual({
      red: 0,
      blue: 0,
    });
  });
});

describe('boutPoints', () => {
  it('a duel bout: the sum of its duels', () => {
    expect(boutPoints(COMPLETED, true, null)).toEqual({ red: 13, blue: 11 });
  });

  it('any other bout: its row, so a best-of keeps its last round (the anti-goal)', () => {
    expect(boutPoints(COMPLETED, false, null)).toEqual({ red: 5, blue: 4 });
    expect(boutPoints({ red_score: null, blue_score: 7 }, false, null)).toEqual({
      red: 0,
      blue: 7,
    });
  });
});

describe('duelsWon', () => {
  it('reads the round-win columns', () => {
    expect(duelsWon({ red_round_wins: 2, blue_round_wins: null })).toEqual({ red: 2, blue: 0 });
  });
});
