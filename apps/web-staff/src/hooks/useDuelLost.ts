'use client';

/**
 * "Duel lost" (slice 6, rulings 1243, 1310; calls 11, 40): a team loses the open duel, or both
 * do. It is an "End round" that names who lost (`lost`), written on the tablet as a row of the
 * bout's queue, so it works with no network: the tablet closes the duel at once (`tabletRound`:
 * the other team wins it, nobody for both, on its board) and the server agrees when the row lands
 * (`duel_lost`).
 *
 * One press each, never a Start and never a pick:
 *   - `loseAtHalt(side, series)`: the halt's button of a running duel, on the board on the screen
 *     (`pressedOn`, as "End round" does).
 *   - `queueLoss(lost, duel, endScore)`: "Duel lost: no Fighter" in "Who fights?". Confirm writes
 *     the present side's row, then the Start or the advance it was asked with, and only then this
 *     (`lossAfter`): the server ends only an open round (call 11), and the queue is sent in its
 *     order (correction 22). A Start or an advance the tablet did not write queues no loss.
 *
 * Both go through the round press's one writer (`useRoundPress`), as "End round" does.
 */
import { useCallback } from 'react';
import type { MatchFormatConfig, SeriesPlan } from '@myclash/types';
import { pressedOn } from '../components/end-guard';
import { editionOf } from '../lib/bout-edition';
import { lostOf } from '../lib/duel-picker';
import type { WhoStartsOccasion, WhoStartsPicks, SideQuestion } from '../lib/fighter-picker';
import { survivorEndOf } from '../lib/swap-cue';
import type { OutboxEntry, PressedOn } from '../offline/db';
import { seriesVerdict, type PadRound, type PadSeries } from '../offline/pad-series';
import type { Proceed } from './fighter-picker-taps';
import { useRoundPress, type RoundPressArgs } from './usePadRounds';

/** Who lost a duel: a team's colour, or both. */
export type DuelLoss = NonNullable<OutboxEntry['lost']>;

/** Whether the tablet wrote the press (`writeHit`). */
type Written = 'saved' | 'not_saved';

export interface DuelLost {
  /** One "End round" of duel `duel` that names who lost it, on the board `endScore`. */
  queueLoss: (lost: DuelLoss, duel: number, endScore: PressedOn) => Promise<Written>;
  /** The halt's "Duel lost" of `side`: the open duel, on the board on the screen. */
  loseAtHalt: (side: 'red' | 'blue', series: PadSeries) => Promise<Written>;
}

type DuelLostArgs = RoundPressArgs & { matchFormat: MatchFormatConfig };

/** A duel never fought has no hit: 0–0 (ruling 1310). */
const NEVER_FOUGHT: PressedOn = { red: 0, blue: 0 };

/**
 * Confirm's press in "Who fights?": the one it was asked with (the Start, or "Start duel N"),
 * then, when a side answered "Duel lost: no Fighter", that loss on 0–0. Otherwise the press alone.
 * The loss waits for the press's `'saved'` (review B4, I1): a Start or an advance the tablet did
 * not write keeps its "not saved" alert, and no loss is queued behind it (the server would hold a
 * loss with no open duel, and every later row of the bout behind it).
 */
export function lossAfter(
  question: { occasion: WhoStartsOccasion; sides: readonly SideQuestion[] },
  picks: WhoStartsPicks,
  proceed: Proceed,
  queueLoss: DuelLost['queueLoss'],
): Proceed {
  const loss = lostOf(question, picks);
  if (loss === null) return proceed;
  return async () => {
    if ((await proceed()) !== 'saved') return 'not_saved';
    return queueLoss(loss.lost, loss.duel, NEVER_FOUGHT);
  };
}

/** What the halt's "Duel lost" does to the series, for its Confirm's words. */
export type LossOutcome = 'goesOn' | 'ends' | 'extra';

/**
 * What the halt's "Duel lost" of `side` does: in the extra duel it ends the bout (`extra`); in a
 * regular duel the series owner (`seriesVerdict`), over the closed duels plus this loss, says
 * whether the bout ends (a clinch, the last duel of a Pool) or goes on.
 */
export function lossOutcomeOf(
  side: 'red' | 'blue',
  series: Pick<PadSeries, 'closed' | 'round'>,
  plan: SeriesPlan,
): LossOutcome {
  if (series.round > plan.rounds) return 'extra';
  // The verdict counts who won each duel, never its board.
  const winnerColor = side === 'red' ? 'blue' : 'red';
  const lost: PadRound = {
    round: series.round,
    redScore: 0,
    blueScore: 0,
    winnerColor,
    by: 'tablet',
  };
  const closed = [...series.closed.filter((one) => one.round !== series.round), lost];
  return seriesVerdict(closed, plan, true).decided === null ? 'goesOn' : 'ends';
}

export function useDuelLost(args: DuelLostArgs): DuelLost {
  const { match, matchFormat } = args;
  const press = useRoundPress(args);
  const queueLoss = useCallback(
    (lost: DuelLoss, duel: number, endScore: PressedOn) => press('end', duel, endScore, lost),
    [press],
  );
  const loseAtHalt = useCallback(
    (side: 'red' | 'blue', series: PadSeries) => {
      const edition = editionOf(match);
      const board = pressedOn(
        series,
        matchFormat,
        match,
        edition,
        survivorEndOf(match, matchFormat),
      );
      return queueLoss(side, series.round, board);
    },
    [queueLoss, match, matchFormat],
  );
  return { queueLoss, loseAtHalt };
}
