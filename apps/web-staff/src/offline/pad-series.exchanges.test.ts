/**
 * The Exchanges of the open round, as the pad counts them for a swap rule (slice 3a, call 10;
 * rulings 1228, 1258): the server's rows of the round, not voided, plus the ones the tablet still
 * holds. A "no exchange" counts; a card is no Exchange.
 */
import { describe, expect, it } from 'vitest';
import { padSeries } from './pad-series';
import { ROUND_1, bout, cardAgainstRed, double, end, hit, row, start } from './pad-series.fixtures';

/** A "no exchange" the tablet still holds. */
const noExchange = (round?: number) => ({ ...row('no_exchange', round), pending: true });

describe('the Exchanges of the open round', () => {
  it('counts the server’s rows and the queued ones, a "no exchange" included, never a card', () => {
    const series = padSeries(
      bout({
        bestOf: 1,
        exchanges: [row('clean'), row('double'), row('no_exchange')],
        penalties: [cardAgainstRed(1)],
        queued: [hit('red', 1), noExchange()],
        queuedPenalties: [cardAgainstRed(1)],
      }),
    );
    expect(series.exchanges).toBe(5);
  });

  it('counts only the open round’s rows in a best-of bout', () => {
    const series = padSeries(
      bout({
        server: { ...ROUND_1, currentRound: 2 },
        exchanges: [row('clean', 1), row('double', 1), row('no_exchange', 2)],
        queued: [hit('blue', 1, 2), double(2)],
      }),
    );
    expect(series).toMatchObject({ round: 2, exchanges: 3 });
  });

  it('is 0 in a new round the tablet opened', () => {
    const series = padSeries(
      bout({
        exchanges: [row('clean', 1), row('no_exchange', 1)],
        queued: [hit('red', 1, 1), noExchange(1)],
        roundPresses: [end(1, 1, 0), start(2)],
      }),
    );
    expect(series).toMatchObject({ round: 2, exchanges: 0 });
  });
});
