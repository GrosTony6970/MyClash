/**
 * The score on the pad with a score correction in it (ruling 2054), in the cases the server's own
 * scorer is tested on (`scoring.service.score-corrections.test.ts`): the two must say the same.
 */
import { describe, expect, it } from 'vitest';
import type { MatchScoreCorrection } from '@myclash/ui';
import { padSeries } from './pad-series';
import { bout, cardAgainstRed, double, FORMAT, hit, ROUND_1 } from './pad-series.fixtures';

const correction = (
  side: 'red' | 'blue',
  points: number,
  round: number | null = 1,
): MatchScoreCorrection => ({
  id: `${side}${points}`,
  client_uuid: `${side}${points}`,
  match_id: 'm1',
  registration_id: side,
  team_id: null,
  points,
  sequence: 9,
  round_number: round,
  clock_time_ms: 0,
  occurred_at: '2026-12-30T10:00:00.000Z',
  voided: false,
});
const board = (args: Parameters<typeof bout>[0]) => {
  const { redScore, blueScore, redQueued, blueQueued } = padSeries(bout(args));
  return { score: [redScore, blueScore], queued: [redQueued, blueQueued] };
};
const DOWN = { ...FORMAT, pointCap: 5, scoringDirection: 'reverse_zero_loses' as const };
const server = (redScore: number, blueScore: number) => ({ ...ROUND_1, redScore, blueScore });

describe('a correction the tablet still holds', () => {
  it('adds its points to its side, or takes them, and says they are not sent', () => {
    const held = { bestOf: 1, server: server(3, 1) };
    expect(board({ ...held, queuedCorrections: [correction('red', 2)] })).toEqual({
      score: [5, 1],
      queued: [2, 0],
    });
    expect(board({ ...held, queuedCorrections: [correction('blue', -1)] })).toEqual({
      score: [3, 0],
      queued: [0, -1],
    });
  });

  it('counts on its own side in a bout that counts down', () => {
    const args = { bestOf: 1, matchFormat: DOWN, server: server(5, 3) };
    expect(board({ ...args, queuedCorrections: [correction('red', -1)] }).score).toEqual([4, 3]);
  });

  it('that reaches the cap closes the round with no network, as a hit does', () => {
    const series = padSeries(
      bout({ server: server(3, 1), queuedCorrections: [correction('red', 2)] }),
    );
    expect(series.closed).toEqual([
      expect.objectContaining({ round: 1, redScore: 5, winnerColor: 'red', by: 'tablet' }),
    ]);
    expect(series.awaitingStart).toBe(true);
  });

  it('counts in its own round', () => {
    const series = padSeries(
      bout({ server: server(5, 1), queuedCorrections: [correction('blue', 1, 2)] }),
    );
    expect([series.round, series.redScore, series.blueScore]).toEqual([2, 0, 1]);
  });

  it('goes to zero with the hits when the doubles limit wipes the board; a card stays', () => {
    const args = {
      bestOf: 1,
      server: server(4, 1),
      corrections: [correction('red', 1)],
      queued: [double(), double(), double()],
      queuedCorrections: [correction('blue', 2)],
      queuedPenalties: [cardAgainstRed(1)],
    };
    expect(board(args).score).toEqual([-1, 0]);
  });
});

describe('a correction the server holds', () => {
  it('is in the server’s score already: a bout that counts down turns the hits alone', () => {
    // Red hit for 2, so Blue is on 3; the referee took 1 from Red, who is on 4.
    const args = {
      bestOf: 1,
      matchFormat: DOWN,
      server: server(4, 3),
      exchanges: [hit('red', 2)],
      corrections: [correction('red', -1)],
    };
    expect(board(args).score).toEqual([4, 3]);
    expect(board({ ...args, queued: [hit('blue', 1)] })).toEqual({
      score: [3, 3],
      queued: [-1, 0],
    });
  });

  it.each([
    ['the doubles limit wiped', 0, 0, [double(), double(), double()]],
    ['a forfeit fixed', 0, 5, []],
    ['an organiser typed', 1, 4, []],
  ])(
    'on a bout that is over, a score %s is shown as the server wrote it',
    (_who, red, blue, hits) => {
      const over = {
        bestOf: 1,
        matchFormat: DOWN,
        server: { ...server(red, blue), over: true },
        exchanges: hits,
        corrections: [correction('red', 2)],
      };
      expect(board(over)).toEqual({ score: [red, blue], queued: [0, 0] });
    },
  );

  it('that brings both to zero makes 0-0 a real score, never "not scored yet"', () => {
    const args = {
      bestOf: 1,
      matchFormat: DOWN,
      server: server(0, 0),
      exchanges: [hit('red', 5), hit('blue', 4)],
      corrections: [correction('red', -1)],
    };
    expect(board(args).score).toEqual([0, 0]);
    expect(board({ ...args, corrections: [] }).score).toEqual([5, 5]);
  });
});
