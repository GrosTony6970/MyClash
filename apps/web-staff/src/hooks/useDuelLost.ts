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
 *     order (correction 22).
 */
import { useCallback } from 'react';
import type { MatchFormatConfig } from '@myclash/types';
import { pressedOn } from '../components/end-guard';
import type { MatchInfo } from '../components/MatchView';
import { editionOf } from '../lib/bout-edition';
import { lostOf } from '../lib/duel-picker';
import type { WhoStartsOccasion, WhoStartsPicks, SideQuestion } from '../lib/fighter-picker';
import { boutNames } from '../lib/held-hit';
import { survivorEndOf } from '../lib/swap-cue';
import type { OutboxEntry, PressedOn } from '../offline/db';
import type { PadSeries } from '../offline/pad-series';
import { queueRoundPress } from '../offline/press-queue';
import type { SyncEngine } from '../offline/sync';
import type { Proceed } from './fighter-picker-taps';
import { writeHit } from './useScoringSubmit';

type Translate = (key: string, values?: Record<string, string | number>) => string;

/** Who lost a duel: a team's colour, or both. */
export type DuelLoss = NonNullable<OutboxEntry['lost']>;

export interface DuelLost {
  /** One "End round" of duel `duel` that names who lost it, on the board `endScore`. */
  queueLoss: (lost: DuelLoss, duel: number, endScore: PressedOn) => Promise<void>;
  /** The halt's "Duel lost" of `side`: the open duel, on the board on the screen. */
  loseAtHalt: (side: 'red' | 'blue', series: PadSeries) => Promise<void>;
}

interface DuelLostArgs {
  match: MatchInfo;
  matchFormat: MatchFormatConfig;
  syncEngine: Pick<SyncEngine, 'sendBehind'> | null | undefined;
  /** This screen just wrote a press: the clock reads the queue now. */
  pressed: () => void;
  setError: (message: string | null) => void;
  t: Translate;
}

/** A duel never fought has no hit: 0–0 (ruling 1310). */
const NEVER_FOUGHT: PressedOn = { red: 0, blue: 0 };

/**
 * Confirm's press in "Who fights?": the one it was asked with (the Start, or "Start duel N"),
 * then, when a side answered "Duel lost: no Fighter", that loss on 0–0. Otherwise the press alone.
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
    await proceed();
    await queueLoss(loss.lost, loss.duel, NEVER_FOUGHT);
  };
}

export function useDuelLost(args: DuelLostArgs): DuelLost {
  const { match, matchFormat, syncEngine, pressed, setError, t } = args;
  const bout = boutNames(match);
  const queueLoss = useCallback(
    async (lost: DuelLoss, duel: number, endScore: PressedOn) => {
      setError(null);
      const written = await writeHit(
        async () => {
          await queueRoundPress({
            matchId: match.id,
            action: 'end',
            round: duel,
            bout,
            endScore,
            lost,
          });
        },
        syncEngine,
        pressed,
      );
      if (written === 'not_saved') setError(t('scoring.lice.hitNotSaved'));
    },
    // `bout` is three strings of the bout's row: its fields are the dependency.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [match.id, bout.label, bout.red, bout.blue, syncEngine, pressed, setError, t],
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
