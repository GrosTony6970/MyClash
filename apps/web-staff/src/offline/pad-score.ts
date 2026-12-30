/**
 * The score of one round on the pad (`pad-series.ts`): the server's part, plus what the tablet holds.
 *
 * Pure: no store, no React. The caller gives the rows.
 */
import { applyScoringDirection, belowZero, doublesLimitWipes } from '@myclash/types';
import type { ExchangeRow, MatchScoreCorrection, Penalty } from '@myclash/ui';
import type { PadSeriesArgs, ServerRounds } from './pad-series';
import { countsDown } from './pad-server-score';
import { deltasOf } from './provisional-deltas';

/** What the score of one round is made of, beside the server's row. */
interface RoundRows {
  serverCards: readonly Penalty[];
  serverCorrections: readonly MatchScoreCorrection[];
  queued: readonly ExchangeRow[];
  queuedCards: readonly Penalty[];
  queuedCorrections: readonly MatchScoreCorrection[];
  doubles: number;
}

type ServerScore = Pick<ServerRounds, 'redScore' | 'blueScore'>;
interface Sides {
  red: number;
  blue: number;
}

/** What each side has earned on the server, read back from its row. */
function earnedOf(args: PadSeriesArgs, base: ServerScore | null, beside: Sides): Sides {
  if (!base) return { red: 0, blue: 0 };
  const part = { red: base.redScore - beside.red, blue: base.blueScore - beside.blue };
  const { pointCap } = args.matchFormat;
  return countsDown(args) ? { red: pointCap - part.blue, blue: pointCap - part.red } : part;
}

/**
 * A round's score on the pad: the server's part plus what the tablet holds.
 * The ONE place the pad adds a queued hit, card or score correction to a score.
 *
 * It adds in EARNED points and turns them into the score with the server's own
 * function (`applyScoringDirection`): in a bout that counts down a hit takes
 * its points off the OPPONENT, and a side stops at zero. A card's points land
 * after that, on the carded fighter's own side (`recomputeMatchScore`), so the
 * server's cards of the round are taken out before the turn and put back
 * after. In a bout that counts up this is the server's score plus the queue.
 *
 * What the queue adds is measured, then put on the server's row as it stands: a
 * row that is not its sheet's (the doubles limit wiped it, a forfeit fixed it)
 * cannot be read back into earned points, and with nothing queued it is shown
 * as the server wrote it.
 *
 * `base` is null for a round the server has not scored: nobody has earned
 * anything in it. A card of that round the server's list already holds counts
 * (the list of cards can land before the bout's row).
 *
 * `doubles`: the round's, the queue's included. Once they reach a limit that
 * wipes the board, no hit and no score correction counts any more, and the
 * cards stand alone (`doublesLimitWipes`, the server's own rule).
 */
export function scoreOnPad(args: PadSeriesArgs, base: ServerScore | null, rows: RoundRows) {
  const { matchFormat } = args;
  // A bout that is over keeps the server's row: an override or a forfeit stands beside its sheet.
  const wiped = !args.server.over && doublesLimitWipes(args, matchFormat, rows.doubles);
  const carded = deltasOf(args, { penalties: rows.serverCards });
  const beside = deltasOf(args, {
    penalties: rows.serverCards,
    corrections: rows.serverCorrections,
  });
  const hits = deltasOf(args, { exchanges: rows.queued });
  const added = deltasOf(args, {
    penalties: rows.queuedCards,
    corrections: wiped ? [] : rows.queuedCorrections,
  });

  const earned = earnedOf(args, base, beside);
  const scored = (plus: Sides) => {
    const { red, blue } = { red: earned.red + plus.red, blue: earned.blue + plus.blue };
    const score = applyScoringDirection(matchFormat, red, blue);
    return { red: score.redScore + beside.red, blue: score.blueScore + beside.blue };
  };
  const unhit = scored({ red: 0, blue: 0 });
  const hit = scored(hits);
  const sent = base ? { red: base.redScore, blue: base.blueScore } : unhit;
  const withHits = wiped
    ? carded
    : { red: sent.red + hit.red - unhit.red, blue: sent.blue + hit.blue - unhit.blue };
  const redScore = withHits.red + added.red;
  const blueScore = withHits.blue + added.blue;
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
