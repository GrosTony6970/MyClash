/**
 * The score of one round on the pad (`pad-series.ts`): the server's part, plus what the tablet holds.
 *
 * Pure: no store, no React. The caller gives the rows.
 */
import { applyScoringDirection, belowZero } from '@myclash/types';
import type { ExchangeRow, Penalty } from '@myclash/ui';
import type { PadSeriesArgs, ServerRounds } from './pad-series';
import { countsDown, limitWipes } from './pad-server-score';
import { provisionalDeltas } from './pending-events';

/**
 * A round's score on the pad: the server's part plus what the tablet holds.
 * The ONE place the pad adds a queued hit or card to a score.
 *
 * It adds in EARNED points and turns them into the score with the server's own
 * function (`applyScoringDirection`): in a bout that counts down a hit takes
 * its points off the OPPONENT, and a side stops at zero. A card's points land
 * after that, on the carded fighter's own side (`recomputeMatchScore`), so the
 * server's cards of the round are taken out before the turn and put back
 * after. In a bout that counts up this is the server's score plus the queue.
 *
 * `base` is null for a round the server has not scored: nobody has earned
 * anything in it. A card of that round the server's list already holds counts
 * (the list of cards can land before the bout's row).
 *
 * `doubles`: the round's, the queue's included. Once they reach a limit that
 * wipes the board, no hit counts any more, and the cards stand alone.
 */
export function scoreOnPad(
  args: PadSeriesArgs,
  base: Pick<ServerRounds, 'redScore' | 'blueScore'> | null,
  rows: {
    serverCards: readonly Penalty[];
    queued: readonly ExchangeRow[];
    queuedCards: readonly Penalty[];
    doubles: number;
  },
) {
  const { redSideId, blueSideId, matchFormat } = args;
  const sum = (exchanges: readonly ExchangeRow[], penalties: readonly Penalty[]) =>
    provisionalDeltas({ exchanges, penalties, redSideId, blueSideId });
  const carded = sum([], rows.serverCards);
  const hits = sum(rows.queued, []);
  const cards = sum([], rows.queuedCards);

  // What each side has earned on the server, read back from its row.
  const part = base
    ? { red: base.redScore - carded.red, blue: base.blueScore - carded.blue }
    : { red: 0, blue: 0 };
  const earned =
    base && countsDown(args)
      ? { red: matchFormat.pointCap - part.blue, blue: matchFormat.pointCap - part.red }
      : part;
  const scored = (plus: { red: number; blue: number }) => {
    const score = applyScoringDirection(
      matchFormat,
      earned.red + plus.red,
      earned.blue + plus.blue,
    );
    return { red: score.redScore + carded.red, blue: score.blueScore + carded.blue };
  };
  const sent = scored({ red: 0, blue: 0 });
  // A bout that is over keeps the server's row: an override or a forfeit stands beside its sheet.
  const wiped = !args.server.over && limitWipes(args, rows.doubles);
  const withHits = wiped ? carded : scored(hits);
  const redScore = withHits.red + cards.red;
  const blueScore = withHits.blue + cards.blue;
  return {
    redScore,
    blueScore,
    redQueued: redScore - sent.red,
    blueQueued: blueScore - sent.blue,
    // A bout that counts down stops at zero: how far under each side went, for
    // the rule of both at zero. Known limit: of a side the SERVER's row already
    // holds at zero, the tablet knows only what its own unsent hits add.
    ...(wiped ? {} : belowZero(matchFormat, earned.red + hits.red, earned.blue + hits.blue)),
  };
}
