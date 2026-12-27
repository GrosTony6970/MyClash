import { describe, expect, it } from 'vitest';
import type { MatchFormatConfig } from '@myclash/types';
import { padSeries, type PadSeriesArgs } from './pad-series';
import {
  FORMAT,
  ROUND_1,
  bout,
  cardAgainstRed,
  double,
  hit,
  row,
  start,
} from './pad-series.fixtures';

/**
 * A Pool bout at 5-3 with no network, and a limit of three doubles that wipes the board. The third
 * double is pressed: the server's board is 0-0 from there, and later hits count for nothing. The pad
 * went on showing 5-3, and added to it. When the network came back the board changed with no word.
 */
const LIMIT = 3;
const fought = (over: Partial<PadSeriesArgs> = {}, format: Partial<MatchFormatConfig> = {}) =>
  padSeries(
    bout({
      bestOf: 1,
      matchFormat: { ...FORMAT, pointCap: 10, maxDoubleHits: LIMIT, ...format },
      server: { ...ROUND_1, redScore: 5, blueScore: 3 },
      exchanges: [row('double'), row('double')],
      ...over,
    }),
  );

describe('the live board at the doubles limit, with no network', () => {
  it('goes to 0-0 on the double that reaches it, under both outcomes that wipe', () => {
    for (const maxDoubleHitOutcome of ['double_loss_zero_scores', 'draw_zero_scores'] as const) {
      const series = fought({ queued: [double()] }, { maxDoubleHitOutcome });
      expect(series).toMatchObject({ redScore: 0, blueScore: 0, doubles: 3, decided: null });
      // What the tablet still holds takes the server's 5 and 3 away.
      expect(series).toMatchObject({ redQueued: -5, blueQueued: -3 });
    }
  });

  it('counts no hit after it, and none pressed before it', () => {
    const queued = [hit('blue', 2), double(), hit('red', 1)];
    expect(fought({ queued })).toMatchObject({ redScore: 0, blueScore: 0 });
  });

  it('still counts a card, on the side of the one who got it', () => {
    const series = fought({ queued: [double()], queuedPenalties: [cardAgainstRed(1)] });
    expect(series).toMatchObject({ redScore: -1, blueScore: 0 });
  });

  it('gives a bout that counts down 0-0 too, and nobody under zero', () => {
    const series = fought({ queued: [double()] }, { scoringDirection: 'reverse_zero_loses' });
    expect(series).toMatchObject({ redScore: 0, blueScore: 0 });
    expect(series).not.toHaveProperty('redBelowZero');
  });

  // The organiser overrode the result of a double loss to 5-0: the row holds it, the sheet does not.
  it('keeps the result of a bout that is over, whatever its sheet says', () => {
    const over = { ...ROUND_1, over: true, redScore: 5, blueScore: 0 };
    const series = fought({
      server: over,
      exchanges: [row('double'), row('double'), row('double')],
    });
    expect(series).toMatchObject({ redScore: 5, blueScore: 0, redQueued: 0, blueQueued: 0 });
  });

  it('keeps the board under the limit, where the result stands, and in a bracket', () => {
    const board = { redScore: 5, blueScore: 3 };
    expect(fought()).toMatchObject(board);
    expect(fought({ queued: [double()] }, { maxDoubleHitOutcome: 'result_stands' })).toMatchObject(
      board,
    );
    expect(fought({ queued: [double()], phaseType: 'single_elim' })).toMatchObject(board);
    expect(fought({ queued: [double()] }, { maxDoubleHits: null })).toMatchObject(board);
  });
});

describe('a round the limit closed on the tablet', () => {
  it('is closed at 0-0 when the format calls it a draw, and round 2 starts from nothing', () => {
    const series = padSeries(
      bout({
        matchFormat: { ...FORMAT, maxDoubleHitOutcome: 'draw_zero_scores' },
        queued: [hit('red', 2, 1), double(1), double(1), double(1), hit('blue', 1, 2)],
        roundPresses: [start(2)],
      }),
    );
    expect(series.closed).toEqual([
      { round: 1, redScore: 0, blueScore: 0, winnerColor: null, by: 'tablet' },
    ]);
    expect(series).toMatchObject({ round: 2, redScore: 0, blueScore: 1 });
  });
});
