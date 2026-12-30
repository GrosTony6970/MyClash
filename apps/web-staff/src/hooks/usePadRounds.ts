'use client';

/**
 * The rounds of the bout on screen, and its two round buttons.
 *
 * The view is `padSeries` (the server's row, its hits, and what the tablet
 * still holds), behind the screen's own memory of what it showed a moment ago
 * (`rememberSeries`: the race it handles is named there). A bout of one round
 * goes through the same view, with one round.
 *
 * "Start round N" and "End round" act on this screen at once and are sent
 * behind, with a network or with none, as a clock press is (operator,
 * 2026-10-10): each is written on the tablet as a row of the bout's queue. A
 * refusal comes a moment later. The row is then held in the inbox, the view
 * goes back to the server's row, and the reason is said at the clock.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  chainAllowsLevelEnd,
  runsRounds,
  type AfterblowMode,
  type MatchFormatConfig,
  type SeriesPlan,
} from '@myclash/types';
import { editionOf } from '../lib/bout-edition';
import { startOccasion } from '../lib/duel-picker';
import { sideIdOf } from '../lib/bout-sides';
import { endRefusedOnPad, pressedOn } from '../components/end-guard';
import type { MatchInfo } from '../components/MatchView';
import type { ClockState } from '../components/scoreboard-clock';
import { clockAtTap } from '../lib/protest-tap';
import { boutNames } from '../lib/held-hit';
import { survivorEndOf } from '../lib/swap-cue';
import { endRefusalMessage } from '../lib/end-refusal-copy';
import type { OutboxEntry, PressedOn } from '../offline/db';
import { boutOver, padSeries, type PadSeries, type ServerRounds } from '../offline/pad-series';
import { teamSizeOf, type TallyBout } from '../offline/pad-tally';
import { forgotten, showSeries, type SeriesMemory } from '../offline/pad-series-memory';
import { queueRoundPress } from '../offline/press-queue';
import type { SyncEngine } from '../offline/sync';
import type { FighterPicker } from './useFighterPicker';
import type { MatchScoringData } from './useMatchScoringData';
import { writeHit } from './useScoringSubmit';

type Translate = Parameters<typeof endRefusalMessage>[1];

export interface PadRounds {
  isBestOf: boolean;
  bestOf: number;
  /** The plan it was handed, unchanged: the screens below this hook read it here. */
  plan: SeriesPlan;
  /** The rounds as the screen shows them. */
  series: PadSeries;
  /** "Start round N+1", at the round break. */
  startNextRound: () => void;
  /** "End round": the round goes to the leader of the score on the screen. */
  endRound: () => void;
  /** The official took an entry back: what the screen remembered no longer holds. */
  forget: () => void;
}

interface PadRoundsArgs {
  /** "Who starts?" (`useFighterPicker`): asked at "Start round N", then the round press. */
  askWhoStarts: FighterPicker['ask'];
  /** The pad's one plan of the bout (`MatchView`, `boutPlanOf`): this hook builds none. */
  plan: SeriesPlan;
  match: MatchInfo;
  matchFormat: MatchFormatConfig;
  /** The bout's afterblow mode (`rulesOnPad`): survivor's tally prices each hit under it. */
  afterblowMode: AfterblowMode;
  scoring: Pick<
    MatchScoringData,
    | 'activeExchanges'
    | 'activePenalties'
    | 'activeCorrections'
    | 'pendingExchanges'
    | 'pendingPenalties'
    | 'pendingCorrections'
    | 'queuedRoundPresses'
  >;
  clockState: ClockState | null;
  /** A row of this bout is held in the inbox. */
  held: boolean;
  syncEngine: Pick<SyncEngine, 'sendBehind'> | null | undefined;
  /** This screen just wrote a press: the clock reads the queue now. */
  pressed: () => void;
  setError: (message: string | null) => void;
  /** Reads the bout again from the server. */
  readBout: () => void;
  t: Translate;
}

/** The server's row of the bout, as far as the rounds read it. */
function useServerRounds(match: MatchInfo): ServerRounds {
  const { currentRound, awaitingRoundAdvance, status, roundsJson, redScore, blueScore } = match;
  return useMemo(
    () => ({
      currentRound: currentRound ?? 1,
      awaitingRoundAdvance: !!awaitingRoundAdvance,
      over: boutOver(status),
      roundsJson,
      redScore,
      blueScore,
    }),
    [currentRound, awaitingRoundAdvance, status, roundsJson, redScore, blueScore],
  );
}

/** What the round's tally reads of the bout beside its rows: survivor's inputs among them. */
function useTallyBout({ match, matchFormat, afterblowMode }: PadRoundsArgs): TallyBout {
  const redTeamSize = teamSizeOf(match.redTeam);
  const blueTeamSize = teamSizeOf(match.blueTeam);
  return useMemo(
    () => ({ matchFormat, afterblowMode, redTeamSize, blueTeamSize }),
    [matchFormat, afterblowMode, redTeamSize, blueTeamSize],
  );
}

/** The rounds computed from what the server and the tablet hold now (`padSeries`). */
function useSeriesNow(args: PadRoundsArgs): PadSeries {
  const { match, scoring, held, plan } = args;
  const { matchNumberLabel } = match;
  const tallyBout = useTallyBout(args);
  const phaseType = match.phaseType ?? undefined;
  const edition = editionOf(match);
  const server = useServerRounds(match);
  const [redSideId, blueSideId] = [sideIdOf(match, 'red'), sideIdOf(match, 'blue')];
  const { activeExchanges, activePenalties, pendingExchanges, pendingPenalties } = scoring;
  const { activeCorrections, pendingCorrections, queuedRoundPresses } = scoring;
  return useMemo(
    () =>
      padSeries({
        plan,
        phaseType,
        matchNumberLabel,
        ...tallyBout,
        server,
        redSideId,
        blueSideId,
        exchanges: activeExchanges,
        penalties: activePenalties,
        corrections: activeCorrections,
        queued: pendingExchanges,
        queuedPenalties: pendingPenalties,
        queuedCorrections: pendingCorrections,
        roundPresses: queuedRoundPresses,
        held,
        edition,
      }),
    [
      plan,
      phaseType,
      matchNumberLabel,
      tallyBout,
      server,
      redSideId,
      blueSideId,
      activeExchanges,
      activePenalties,
      activeCorrections,
      pendingExchanges,
      pendingPenalties,
      pendingCorrections,
      queuedRoundPresses,
      held,
      edition,
    ],
  );
}

/**
 * The rounds to SHOW: the view computed now, behind what this screen showed
 * last for this bout (`pad-series-memory.ts`).
 */
function useSeriesShown(now: PadSeries, args: PadRoundsArgs) {
  const { match, held, readBout, plan } = args;
  // Kept as text beside the memory: the memory is built again at each draw,
  // and the state is set only when it DIFFERS, or the draw would never settle.
  const [seen, setSeen] = useState<{ matchId: string; memory: SeriesMemory; text: string } | null>(
    null,
  );
  const before = seen?.matchId === match.id ? seen.memory : null;
  // `match` is a new object at each read of the bout: it is the read's identity.
  const memory = showSeries(now, before, { held, plan, read: match });
  const standsOver = memory.over !== null;
  const text = JSON.stringify([memory.view, standsOver, memory.forgotten ?? null]);
  if (seen?.matchId !== match.id || seen.text !== text) {
    setSeen({ matchId: match.id, memory, text });
  }
  // The memory began to stand over the server's view: the queue is empty, so
  // the server holds every row. Its answer is asked for now, and the memory
  // goes when that read lands (`showSeries`).
  useEffect(() => {
    if (standsOver) readBout();
  }, [standsOver, readBout]);
  // The official took an entry back. The queue is read again a moment later:
  // until the view computed changes, nothing is remembered.
  const forget = useCallback(
    () => setSeen({ matchId: match.id, memory: forgotten(now), text: '' }),
    [match.id, now],
  );
  return { series: memory.view, forget };
}

/** What the round press reads of the screen. */
export type RoundPressArgs = Pick<
  PadRoundsArgs,
  'match' | 'syncEngine' | 'pressed' | 'setError' | 't'
>;

/**
 * Writes a round press on the tablet, as a row of the bout's queue: the one writer of "Start round
 * N", "End round" and "Duel lost" (an end that names who lost, `useDuelLost`). It says whether the
 * row was written: a press behind it waits for `'saved'`.
 */
export function useRoundPress({ match, syncEngine, pressed, setError, t }: RoundPressArgs) {
  const bout = boutNames(match);
  return useCallback(
    async (
      action: 'advance' | 'end',
      round: number,
      endScore?: PressedOn,
      lost?: OutboxEntry['lost'],
    ) => {
      setError(null);
      const written = await writeHit(
        async () => {
          await queueRoundPress({ matchId: match.id, action, round, bout, endScore, lost });
        },
        syncEngine,
        pressed,
      );
      if (written === 'not_saved') setError(t('scoring.lice.hitNotSaved'));
      return written;
    },
    // `bout` is three strings of the bout's row: its fields are the dependency.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [match.id, bout.label, bout.red, bout.blue, syncEngine, pressed, setError, t],
  );
}

export function usePadRounds(args: PadRoundsArgs): PadRounds {
  const { askWhoStarts, plan, match, matchFormat, clockState, setError, t } = args;
  const bestOf = match.bestOf ?? 1;
  const { series, forget } = useSeriesShown(useSeriesNow(args), args);
  const press = useRoundPress(args);

  // Each round asks who starts it (ruling 1186), each duel who fights it (slice 6); the round press
  // is written after the answer.
  const next = series.round + 1;
  const levelEnd = chainAllowsLevelEnd(
    matchFormat,
    match.phaseType ?? undefined,
    match.matchNumberLabel,
  );
  const startNextRound = () =>
    void askWhoStarts(startOccasion(plan, next, levelEnd), () => press('advance', next));

  // A level round is not ended on the tablet: the two refusals the server
  // gives it are given here first, in the same words, and nothing is queued
  // (`endRefusedOnPad`). A round with a leader ends, as with a network. Survivor is asked by its one
  // owner (`survivorEndOf`), which says no to a bout of more than one round.
  const endRound = () => {
    const edition = editionOf(match);
    const survivorEnd = survivorEndOf(match, matchFormat);
    const refused = endRefusedOnPad({
      matchFormat,
      phaseType: match.phaseType ?? undefined,
      matchNumberLabel: match.matchNumberLabel,
      elapsedMs: clockAtTap(clockState) ?? 0,
      score: series,
      levelStepsTaken: clockState?.levelResolutionSteps ?? 0,
      survivorEnd,
      edition,
    });
    if (refused) setError(endRefusalMessage(refused, t));
    // The row carries the score it is pressed on: the round is closed on it.
    else
      void press('end', series.round, pressedOn(series, matchFormat, match, edition, survivorEnd));
  };

  // A best-of above 1 or any series of duels, even one, runs the round buttons (`runsRounds`).
  return { isBestOf: runsRounds(plan), bestOf, plan, series, startNextRound, endRound, forget };
}
