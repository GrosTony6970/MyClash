'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { MatchHeader } from './MatchHeader';
import { ScoringColumn } from './ScoringColumn';
import { ScoringCenterControls } from './ScoringCenterControls';
import { PadBottomBar } from './PadBottomBar';
import { MatchCorrectionsDrawer } from './MatchCorrectionsDrawer';
import { MatchResultOverlay } from './MatchResultOverlay';
import { resultSides } from './result-winner';
import { AskFirstDialog } from './AskFirstDialog';
import { EndEarlyDialog, ResumeGuardDialog, RoundBreakDialog } from './MatchPauseDialogs';
import { WhoStartsDialog } from './WhoStartsDialog';
import { DuelLostButton } from './DuelLostButton';
import { SwapDueDialog } from './SwapDueDialog';
import { BlindOrderDialog, BlindOrdersButton } from './BlindOrderDialog';
import { PresentationControl } from './PresentationControl';
import { ChangeFighterButton, fighterButtonLabel, fighterButtonLive } from './ChangeFighterButton';
import { SwapDoneButton } from './SwapDoneButton';
import { onPisteOfSides } from './GearSideChips';
import { changeFighterLive, namedCorners, type PickerCorner } from '../lib/fighter-picker';
import { startOccasion } from '../lib/duel-picker';
import { bothTeams, survivorEndOf, swapDoneCorners, type SwapTap } from '../lib/swap-cue';
import { useSwapAnswers } from '../hooks/useSwapAnswers';
import { useSwapCue } from '../hooks/useSwapCue';
import { useI18n } from '@myclash/next-i18n/client';
import { useLevelStep } from '../hooks/useLevelStep';
import { usePadClock } from '../hooks/usePadClock';
import { useFighterPicker } from '../hooks/useFighterPicker';
import { lossOutcomeOf, useDuelLost } from '../hooks/useDuelLost';
import { useBlindOrders } from '../hooks/useBlindOrders';
import { usePadRounds } from '../hooks/usePadRounds';
import { useScoringSubmit, writeHit } from '../hooks/useScoringSubmit';
import { useBoutEvents } from '../hooks/useBoutEvents';
import { useUndoLast } from '../hooks/useUndoLast';
import { useLastTap } from '../hooks/use-last-tap';
import { useDoubleTapAfterEntry } from '../hooks/use-step-guard';
import { useProtestTap } from '../hooks/useProtestTap';
import { protestButtonLive } from '../lib/protest-button';
import { correctionDoor } from '../lib/score-correction';
import { decisionShut, isDecided } from '../lib/winner-decision';
import { clockAtTap } from '../lib/protest-tap';
import type { ProtestPairProps } from './ProtestButton';
import { entryLine, roundStaysClosed } from '../lib/undone-line';
import { boutNames, heldRowNotice } from '../lib/held-hit';
import { isPadLetter, pressButtonOf } from '../lib/pad-keys';
import { endRefusalMessage } from '../lib/end-refusal-copy';
import { refusalMessage } from '../lib/refusal-copy';
import { sideMissing, sideOf } from '../lib/bout-sides';
import { nextSequence as outboxNextSequence } from '../offline/outbox';
import {
  boutStatusOnPad,
  resultUnconfirmed,
  tabletResult,
  tabletWinner,
} from '../offline/pad-clock';
import { holdsItsBout, type PressedOn } from '../offline/db';
import { queuePress } from '../offline/press-queue';
import type { SyncEngine } from '../offline/sync';
import { readMatchConfig } from '../lib/match-config-read';
import { useSendEnded, useSyncState } from '../offline/use-sync-state';
import { useMatchScoringData } from '../hooks/useMatchScoringData';
import { usePadNeighbours } from '../hooks/usePadNeighbours';
import type { ClockState } from './MatchClock';
import type { ClockPress, MatchFormatConfig, TournamentScoringConfig } from '@myclash/types';
import { boutPlanOf, protestRulesOf } from '@myclash/types';
import type { ForfeitAsks } from '@myclash/types/forfeit-rules';
import type { DeclaredOrdersAnswer } from '@myclash/types/lineups';
import type { PresentationStep } from '@myclash/types/presentation';
import type { MatchWeapons } from '@myclash/types/seat-weapons';
import { editionOf } from '../lib/bout-edition';
import type { PadBoutRules, SummaryTeam } from '../lib/bout-read';
import {
  forfeitAsksOnPad,
  rulesOnPad,
  settledConfig,
  type HeldMatchConfig,
} from '../lib/bout-rules';
import { padPointCap, venuesCounterOnPad } from '../lib/venues-pad';
import { cardCatalogueKey } from '../lib/penalty-catalogue';
import { roundEndReason, sideStyle, useWakeLock } from '@myclash/ui';
import { effectiveTimeLimitSeconds, levelChainApplies } from './scoreboard-clock';
import { pendingLevelStep, type LevelStep } from '@myclash/types';
import { resumeBlockedByRuleset } from './resume-guard';
import { decidedSide, endIsEarly, endRefusedOnPad, pressedOn } from './end-guard';
import { padRequest } from '../offline/drill-request';
import { serverNextSequence } from '../lib/sequence-seed';

export interface MatchInfo {
  id: string;
  matchNumberLabel: string;
  /** Round code computed server-side (e.g. LSW-P1-M3). Empty for older matches. */
  roundCode?: string;
  status: string;
  /** Null while the side is not known yet, or while it is a team (`redTeamId`). */
  redRegistrationId: string | null;
  blueRegistrationId: string | null;
  /** A team's side (0282). None on a copy the tablet kept before the bout read carried it. */
  redTeamId?: string | null;
  blueTeamId?: string | null;
  /** Each team side's members (`boutOf`). None on a copy kept before the bout read carried them. */
  redTeam?: SummaryTeam;
  blueTeam?: SummaryTeam;
  /** The Tournament's "Blind line-up" switch; undefined while no summary said it (Call 24). */
  blindLineUp?: boolean;
  /** The weapon per number (slice 7c): undefined while no summary said it; `[]` none. */
  seatWeapons?: readonly (string | null)[];
  /**
   * The bout's own weapons (the Armoury): undefined while no summary said them (or the server could
   * not read them); null when it said none. Read only through `sideWeaponsOf`.
   */
  matchWeapons?: MatchWeapons | null;
  /** The summary's pair, carried to `keepBoutsAskedAt` only: no screen reads it (Call 25). */
  orders?: DeclaredOrdersAnswer;
  redScore: number;
  blueScore: number;
  /** The RECORDED winner. Authoritative over the two scores — a forfeit or a
   *  `referee_decision` override can award the bout to the fighter behind on
   *  points, and the end-of-match overlay announces it to the hall. */
  winnerRegistrationId?: string | null;
  /** The recorded winner when a team won (0282). None on a copy kept before the read carried it. */
  winnerTeamId?: string | null;
  redFighterName?: string;
  blueFighterName?: string;
  redClub?: string | null;
  blueClub?: string | null;
  /** A team side's colour chip, beside its name (call 6). Null for a Fighter's side. */
  redColour?: string | null;
  blueColour?: string | null;
  weapon?: string;
  tournamentId?: string;
  /** Header context line (Tournament · Phase · Piste) — from GET /matches/:id/summary. */
  tournamentName?: string | null;
  poolName?: string | null;
  /** Round token (`SF`, `R16`, `S3`, `GF`) for the phase slot on bracket and
   *  Swiss matches, which have no pool and so named no phase at all. */
  roundToken?: string | null;
  liceName?: string | null;
  eventSlug?: string;
  phaseType?: 'pool' | 'single_elim' | 'double_elim' | 'swiss' | null;
  sideOrder?: 'red_left' | 'blue_left';
  lockedAt?: string | null;
  /** Set by page.tsx from the GET /matches/:id row so the header
   *  can build its back-link href and fetch the lice queue. */
  liceId?: string | null;
  /** Why the match ended ('max_doubles' | 'black_card' | 'forfeit' | ...).
   *  Drives the centre column's black-card banner. Null while in progress. */
  endReason?: string | null;
  // ── Best-of-N rounds (bestOf = 1 → single round, all unset/0 → today's UI) ──
  /** Effective best-of for this match's phase (from GET /matches/:id/summary). */
  bestOf?: number;
  currentRound?: number;
  redRoundWins?: number;
  blueRoundWins?: number;
  /** Closed-round snapshots [{round, redScore, blueScore, winnerColor, endReason}]. */
  roundsJson?: unknown;
  /** A round ended but the series isn't decided — show the Start-round overlay. */
  awaitingRoundAdvance?: boolean;
  /** Can be presented on the big screen (ruling 1823): undefined while no summary said it. */
  presentable?: boolean;
  /** The step of that presentation now; null for none. None on a copy kept before it existed. */
  presentationStep?: PresentationStep | null;
  /** The bout's Event is over: its results are frozen, and the protest button is off. */
  eventOver: boolean;
  /** The end-decision edition of the bout's ruleset version, as the server sent it
   *  (or a kept copy holds it). Read it through `editionOf`, never directly. */
  decisionEdition?: string;
  /** The bout's own rules (`PadBoutRules`); none on a bout kept before they were sent, or when
   *  the server could not build them. Read them through `rulesOnPad`, never directly. */
  rules?: PadBoutRules;
}

export interface MatchViewProps {
  match: MatchInfo;
  apiUrl: string;
  networkStatus: 'online' | 'offline';
  /** Durable-sync engine from the page; exchanges go through its outbox. */
  syncEngine?: SyncEngine | null;
  onRefresh: () => void;
  externalDisplayUrl?: string | null;
  /** Back-link target (admin return URL); falls back to the lice queue. */
  backHref?: string | null;
  /** Builds in-scoring match hrefs (prev/next tiles) with the /scoring
   *  prefix + preserved query. Defaults to a bare /matches/[id]. */
  buildMatchHref?: (id: string) => string;
  /**
   * When the tablet read this bout from the server (ms), if what is on screen
   * is the tablet's COPY, opened because the server could not be reached
   * (`offline/kept-bout.ts`). Null for the server's own answer.
   */
  readFromTabletAt?: number | null;
  /** The server's answer brought another copy of the rules than this screen showed (`nextShown`). */
  rulesChanged: boolean;
  /** The server took a press of the presentation: the page holds its step. */
  onPresented: (step: PresentationStep | null) => void;
}

export function MatchView({
  match,
  apiUrl,
  networkStatus,
  syncEngine,
  onRefresh,
  externalDisplayUrl,
  backHref,
  buildMatchHref,
  readFromTabletAt = null,
  rulesChanged,
  onPresented,
}: MatchViewProps) {
  const { t, locale } = useI18n();
  // The tablet does not sleep while a bout is on its screen (quick win P7).
  useWakeLock();
  // Drives the outbox re-read below: a BACKGROUND drain empties the queue with
  // no mutation to notice it, and the provisional score would otherwise linger
  // after the server had already accepted the hits.
  const syncState = useSyncState(syncEngine ?? null);
  const [nextSequence, setNextSequence] = useState(1);
  // Seed the sequence counter — a fresh mount must NOT restart at 1 when the
  // match already has entries (mid-match reload, device swap, second pad):
  // a stale sequence collides with UNIQUE(match_id, sequence) server-side and
  // the entry lands in the held inbox. The IndexedDB outbox/synced seed covers
  // offline same-device reloads; the server's hits, cards and protests cover
  // device swaps (`serverNextSequence`). Functional max keeps taps recorded
  // before seeding completes monotonic.
  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    void (async () => {
      const seeds = [await outboxNextSequence(match.id)];
      const server = await serverNextSequence(apiUrl, match.id, controller.signal);
      if (server !== null) seeds.push(server);
      if (!cancelled) setNextSequence((n) => Math.max(n, ...seeds));
    })();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [apiUrl, match.id]);
  const [clockLoading, setClockLoading] = useState(false);
  const lastClockTap = useLastTap();
  const [refreshKey, setRefreshKey] = useState(0);
  // The clock on screen: the server's last answer plus the presses this
  // tablet still holds (`usePadClock`). It is read at the open and after each
  // send; a press of this screen moves it at once.
  const padClock = usePadClock({
    apiUrl,
    matchId: match.id,
    refreshKey,
    syncEngine,
    pendingCount: syncState?.pendingCount ?? 0,
    rejectedCount: syncState?.rejectedCount ?? 0,
    t,
  });
  const clockState: ClockState | null = padClock.clock;
  const clockError = padClock.error;
  const { setError: setClockError, readClock: fetchClockState, pressed: clockPressed } = padClock;
  const [drawerOpen, setDrawerOpen] = useState(false);
  const doubleTap = useDoubleTapAfterEntry();
  const [askReopen, setAskReopen] = useState(false);
  const [unlockBusy, setUnlockBusy] = useState(false);
  const [unlockError, setUnlockError] = useState<string | null>(null);
  // Next bout in the lice queue — powers the "Next match →" action on the result overlay.
  const { previous: previousMatch, next: nextMatch } = usePadNeighbours(apiUrl, match, refreshKey);
  // Resume guard: when the operator starts/resumes at zero / in the soft
  // zone, hold the action here and ask first (continue anyway / end the
  // match, or the round of a best-of bout).
  const [pendingResume, setPendingResume] = useState<'start' | 'resume' | null>(null);
  // "End match" was pressed before the cap or the time: the question is up.
  const [pendingEnd, setPendingEnd] = useState(false);
  // End-of-match result overlay; dismiss resets whenever the clock leaves
  // 'ended' so Reopen → end shows it again.
  const [resultDismissed, setResultDismissed] = useState(false);

  /**
   * The rules the referee presses, and the display around them.
   *
   * The bout's own rules ride on the bout read (`match.rules`); its
   * Tournament's `/match-config` gives the display, and the rules of a bout
   * read without its own (`rulesOnPad`). Cached on the tablet, because the
   * failure mode here is silent and permanent: the match and the config are
   * separate requests, on a weak hall network one lands and the other does not,
   * and a pad on the default +2/+1 under a ruleset that says +3 queues a 2,
   * stores a 2, and nothing ever mentions it.
   *
   * `configStale` drives the notice: the rules are not the bout's own, or the
   * display came off the tablet. Better than the default in every case, and
   * unlike the default it admits what it is.
   */
  const [config, setConfig] = useState<HeldMatchConfig | null | undefined>(undefined);
  useEffect(() => {
    if (!match.tournamentId) return;
    const controller = new AbortController();
    let cancelled = false;
    void readMatchConfig<{
      scoringConfig: TournamentScoringConfig;
      matchFormat: MatchFormatConfig;
      forfeitAsks?: ForfeitAsks | null;
    }>(apiUrl, match.tournamentId, controller.signal).then((result) => {
      if (cancelled) return;
      setConfig(result && { ...result.body, fresh: result.fresh });
    });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [match.tournamentId, apiUrl]);
  const heldConfig = settledConfig(match.tournamentId, config);
  const {
    scoringConfig,
    matchFormat,
    stale: configStale,
  } = useMemo(() => rulesOnPad(match.rules, heldConfig), [match.rules, heldConfig]);
  // The pad's one plan of the bout (slice 6, call 30): from its summary and the format above, so a
  // series of duels comes from the bout's own copy only (call 42). Every pad reader takes this one.
  const plan = useMemo(
    () =>
      boutPlanOf(
        {
          bestOf: match.bestOf ?? null,
          phaseType: match.phaseType ?? null,
          matchNumberLabel: match.matchNumberLabel,
        },
        matchFormat,
      ),
    [match.bestOf, match.phaseType, match.matchNumberLabel, matchFormat],
  );

  /**
   * The score, plus what the tablet is still holding.
   *
   * The sum is `padSeries`' (`usePadRounds`, below): the open round's score.
   * `match.redScore` is the server's (or the tablet's copy of it), and offline it stops moving — the read
   * that refreshes it 503s. So a referee scoring three hits in a dead hall
   * watched the number stand still with no way to tell whether the tablet had
   * heard them. The queued hits are on disk; this adds them up, in the
   * direction the bout counts (`scoreOnPad`: a countdown hit takes its points
   * off the opponent).
   *
   * PROVISIONAL, AND SAID SO. The server remains the only thing that DERIVES a
   * stored score — nothing here is written anywhere. This is the optimistic
   * local apply ARCHITECTURE.md §10.2 has described since the sync engine was
   * written and which was never implemented.
   *
   * THE DRAIN RACE IS NOW DEDUPED, and it used to be double-counted here. This
   * block passed empty server lists to `pendingRowsForMatch`, so between a POST
   * succeeding and `markSynced` deleting the outbox row the hit was added twice
   * — the timeline and the double-count chip deduped, the score did not. Going
   * through `useMatchScoringData` means the same `client_uuid` dedupe every
   * other surface gets.
   *
   * It swaps one narrow transient for another rather than removing it: the
   * score can now read one hit LOW for a tick if `/exchanges` lands before the
   * page's `/matches/:id`. Both settle on the next read, and a number that
   * briefly lags is a smaller lie than one that briefly double-counts. A hit
   * the server took leaves the queue at once and the server is read at the
   * end of the pass: while a long queue goes out, the score reads LOW by the
   * hits already taken, and comes right when the pass ends. That dip is
   * accepted (ruling 1294): the board, its counters and every decision read
   * what they read before, and lag together. Only the swap cue's counter of
   * Exchanges does not dip: it counts the hits the server took that its list
   * has not brought yet, matched by `client_uuid` (`offline/sent-rows.ts`; the
   * swap cue's `scoring`, below). A board with no dip is a later slice.
   */
  const scoring = useMatchScoringData({
    apiUrl,
    matchId: match.id,
    tournamentId: match.tournamentId,
    cardKey: match.rules ? cardCatalogueKey(match.rules.cardRulesetId) : null,
    teams: match,
    duelCards: plan.duels ? { plan, currentRound: match.currentRound ?? 1 } : null,
    refreshKey,
    config: scoringConfig,
    scoringUnit: matchFormat.scoringUnit,
    syncPendingCount: syncState?.pendingCount ?? 0,
    syncRejectedCount: syncState?.rejectedCount ?? 0,
  });
  // The swaps answered on this tablet: read again after each press (a Start deletes them).
  const swapAnswers = useSwapAnswers(match.id, padClock.pressTick, bothTeams(match));
  // "Who starts?" at the Start of a team bout and at each "Start round N" (ruling 1186); "Swap due"
  // at Resume, from the cue's numbers `useSwapCue` keeps at each draw (slice 3a).
  const swapTap = useRef<SwapTap | null>(null);
  // A blind line-up (slice 5): the Start asks both Orders, the first one hidden, then shows both.
  const blind = useBlindOrders({ match, syncEngine, setError: setClockError, t });
  // "Duel lost" (slice 6): at a halt, and after the press of "Who fights?" ("no Fighter").
  const duelLost = useDuelLost({
    match,
    matchFormat,
    syncEngine,
    pressed: clockPressed,
    setError: setClockError,
    t,
  });
  const whoStarts = useFighterPicker({
    match,
    syncEngine,
    setError: setClockError,
    t,
    onAnswered: swapAnswers.reread,
    swapTap,
    openOrders: blind.open,
    queueLoss: duelLost.queueLoss,
  });
  const askWhoStarts = whoStarts.ask;
  const askSwap = whoStarts.askSwap;
  // The rounds: which is open, its score, who closed the ones before it. A
  // bout of one round is one round here, so the numerals have ONE source.
  const rounds = usePadRounds({
    askWhoStarts,
    plan,
    match,
    matchFormat,
    afterblowMode: scoringConfig.afterblowMode,
    scoring,
    clockState,
    // With the queued rows, from one read: never "none refused" over rows that are gone.
    held: scoring.boutHeld,
    syncEngine,
    pressed: clockPressed,
    setError: setClockError,
    readBout: onRefresh,
    t,
  });
  const { series, isBestOf, bestOf } = rounds;
  const { redScore, blueScore } = series;
  // A best-of series is decided by its rounds, on the server or on this tablet
  // ahead of it. The clock on screen is then ENDED, whatever the tablet's fold
  // says: the tablet's own "End round" only halts it (the server ends it), and
  // a halted clock offers Resume, "End round" and the Space key. A Resume
  // sent after the deciding round is refused by the server and held.
  const seriesDecided = isBestOf && series.decided !== null;
  const boutClock: ClockState | null =
    seriesDecided && clockState
      ? { ...clockState, status: 'ended', runningFrom: null }
      : clockState;
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reset the dismiss flag when the clock leaves 'ended'.
    if (boutClock?.status !== 'ended') setResultDismissed(false);
  }, [boutClock?.status]);

  // ── Level at time ──────────────────────────────────────────────────────────
  //
  // A bout that is LEVEL when the clock runs out follows the phase's chain of
  // remedies. The server refuses the End and names what to play; the pad reads
  // the same chain so it can LABEL the button before pressing it, and so the
  // clock can wear a skull instead of a numeral once sudden death is live.
  //
  // A ROUND of a best-of match is a bout too, and works the chain from the top:
  // `levelChainApplies` says when, and its own tests say why.
  //
  // Declared HERE, above `onClockAction`, because the resume challenge reads
  // `inSuddenDeath` — a bout in sudden death sits at 00:00 by design.
  const levelSteps = clockState?.levelResolutionSteps ?? 0;
  const chainApplies = levelChainApplies({
    redScore,
    blueScore,
    awaitingRoundAdvance: series.awaitingStart,
    doubles: series.doubles,
    doublesLimit: series.doublesLimit,
  });
  const levelPending: LevelStep | null = chainApplies
    ? pendingLevelStep(
        matchFormat,
        match.phaseType ?? undefined,
        match.matchNumberLabel,
        levelSteps,
      )
    : null;
  // The step already APPLIED — one behind the pending one. Sudden death is
  // terminal, so it is live from the moment it was applied until someone leads.
  const levelApplied: LevelStep | null =
    chainApplies && levelSteps > 0
      ? pendingLevelStep(
          matchFormat,
          match.phaseType ?? undefined,
          match.matchNumberLabel,
          levelSteps - 1,
        )
      : null;
  const inSuddenDeath = levelApplied?.kind === 'sudden_death';

  // A Start, a Halt, a Resume or an End acts on this screen at once and is
  // sent behind, with a network or with none (operator, 2026-10-10). The press
  // is written on the tablet, in the bout's own order with its hits, and the
  // queue sends it. A refusal comes a moment later: the press is then held in
  // the inbox, the clock goes back to what the server says, and the reason is
  // said at the clock (`heldPressNotice`). The page reads the bout again at
  // the end of each send, as it does for a hit.
  // A Start names the copy of the rules on this screen, and the network as the page knows it.
  const bout = boutNames(match);
  const rulesId = match.rules?.id;
  const pressClock = useCallback(
    async (action: ClockPress, endScore?: PressedOn) => {
      setClockError(null);
      const written = await writeHit(
        async () => {
          await queuePress({ matchId: match.id, action, bout, endScore, rulesId, networkStatus });
        },
        syncEngine,
        clockPressed,
      );
      if (written === 'not_saved') lastClockTap.forget(); // "Tap it again": that tap must count.
      if (written === 'not_saved') setClockError(t('scoring.lice.hitNotSaved'));
      // "Duel lost: no Fighter" queues its loss behind a Start only when the Start was written.
      return written;
    },
    // `bout` is three strings of the bout's row: its fields are the dependency. The copy and the
    // network are read at the tap: a stale closure would name the copy the screen no longer shows.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      lastClockTap,
      match.id,
      bout.label,
      bout.red,
      bout.blue,
      rulesId,
      networkStatus,
      syncEngine,
      clockPressed,
      setClockError,
      t,
    ],
  );
  // A Start waits for "Who starts?": Confirm presses with the network and the rules of its render.
  // A layout effect, as the Space listener's below: a key in the gap before the passive effects
  // run must not press with the render before's (closing C Minor 2).
  const pressLatest = useRef(pressClock);
  useLayoutEffect(() => {
    pressLatest.current = pressClock;
  }, [pressClock]);

  // Reopen and Reset are a person's, with a network (ruling 13): the server
  // answers them under the finger, as every clock press did before.
  const askServerClock = useCallback(
    async (action: 'reopen' | 'reset_clock') => {
      setClockLoading(true);
      setClockError(null);
      try {
        const result = await padRequest<ClockState>(apiUrl, `/api/v1/matches/${match.id}/clock`, {
          method: 'POST',
          body: { action },
        });
        if (!result.ok) {
          // A refusal says this screen's picture of the bout is old: read it again.
          onRefresh();
          throw new Error(refusalMessage(result, t, 'scoring.clock.actionFailed') ?? '');
        }
        await fetchClockState();
        // Bump the parent refresh so match.status updates (which gates
        // the scoring buttons + penalty picker).
        onRefresh();
      } catch (err) {
        setClockError(err instanceof Error ? err.message : t('scoring.clock.actionFailed'));
      } finally {
        setClockLoading(false);
      }
    },
    [apiUrl, match.id, fetchClockState, onRefresh, setClockError, t],
  );

  // A bout waiting for a Fighter takes no Start, hit, card or colour swap (operator,
  // 2026-11-24). Asked of the bout on screen, the server's or the tablet's copy: a copy kept
  // while a side was empty refuses Start until a read online brings the Fighter.
  const waitingForFighter = sideMissing(match);
  // Each corner's side, a Fighter or a team (`sideOf`): its cards, protests and counts go to it.
  const redSide = sideOf(match, 'red');
  const blueSide = sideOf(match, 'blue');

  // Clock state machine. Start/Resume at zero remaining / inside the
  // soft-clock zone is challenged first (per the ruleset the clock should not
  // restart) — the modal proceeds with `force`. A Start of a bout waiting for a
  // Fighter is refused here, forced or not: the button, the Space key and the
  // resume warning all come through this one door.
  const onClockAction = useCallback(
    async (
      action: 'start' | 'halt' | 'resume' | 'end' | 'reopen' | 'reset_clock',
      force = false,
      endScore?: PressedOn,
    ) => {
      if (action === 'start' && waitingForFighter) {
        setClockError(t('pad.corrections.boutSideMissing'));
        return;
      }
      // A Re-open cancels a result somebody decided by hand: the official is asked first.
      if (action === 'reopen' && !force && isDecided(match.endReason)) {
        setAskReopen(true);
        return;
      }
      // One button, and the Space key, are Start, Pause and Resume by turn: the second tap of a
      // double is the press after the first, and stopped the clock it had just started. A press
      // forced from the resume warning is the answer to a question, never a double.
      if (!force && (action === 'start' || action === 'halt' || action === 'resume')) {
        if (lastClockTap.isDouble('clock')) return;
        lastClockTap.took('clock');
      }
      if (
        !force &&
        (action === 'start' || action === 'resume') &&
        resumeBlockedByRuleset(
          matchFormat,
          match.phaseType ?? undefined,
          match.matchNumberLabel,
          clockState?.activeMs ?? 0,
          inSuddenDeath,
        )
      ) {
        setPendingResume(action);
        return;
      }
      if (action === 'start')
        return askWhoStarts(startOccasion(plan, 1, false), () => pressLatest.current(action));
      if (action === 'resume') return askSwap(() => pressLatest.current(action));
      if (action === 'reopen' || action === 'reset_clock') await askServerClock(action);
      else await pressClock(action, endScore);
    },
    [
      waitingForFighter,
      match.endReason,
      match.phaseType,
      match.matchNumberLabel,
      matchFormat,
      clockState?.activeMs,
      inSuddenDeath,
      askWhoStarts,
      plan,
      askSwap,
      askServerClock,
      pressClock,
      setClockError,
      lastClockTap,
      t,
    ],
  );

  // Reopen (unlock) a locked match. The API authorizes: organiser always,
  // event staff only when the tournament's auto-lock is disabled (403 otherwise).
  async function handleUnlock() {
    setUnlockBusy(true);
    setUnlockError(null);
    try {
      const result = await padRequest(apiUrl, `/api/v1/matches/${match.id}/unlock`, {
        method: 'POST',
        body: {},
      });
      if (!result.ok) {
        throw new Error(refusalMessage(result, t, 'scoring.match.unlockFailed') ?? '');
      }
      onRefresh();
    } catch (err) {
      setUnlockError(err instanceof Error ? err.message : t('scoring.match.unlockFailed'));
    } finally {
      setUnlockBusy(false);
    }
  }

  // The step of a level bout ("Extra time", "Sudden death") acts on this
  // screen at once and is sent behind, as a clock press is: a row of the
  // bout's queue (`useLevelStep`).
  const takeLevelStep = useLevelStep({
    match,
    matchFormat,
    pending: levelPending,
    stepsTaken: levelSteps,
    round: series.round,
    syncEngine,
    pressed: clockPressed,
    setError: setClockError,
    t,
  });

  // Scoring gate — DB status enum is 'scheduled' | 'running' | 'paused'
  // | 'completed' | 'voided'. Active scoring requires running OR paused.
  // The soft-clock zone does NOT lock scoring any more: with the clock
  // stopped at zero / inside the soft zone the operator keeps full control
  // (points, penalties, corrections) — the ruleset warning moved to the
  // Start/Resume action instead (resume guard below). Best-of also blocks
  // scoring while a round waits for "Start round" (the official must start the
  // next). A decided series has an ended clock on screen (`boutClock`), so its
  // status here is "completed".
  // The bout's status is the pad's: a bout this tablet started with no
  // network is in play here before the server knows (`boutStatusOnPad`).
  const boutStatus = boutStatusOnPad(match.status, boutClock?.status ?? 'idle');
  const scoringEnabled =
    (boutStatus === 'running' || boutStatus === 'paused') &&
    !match.lockedAt &&
    !series.awaitingStart &&
    !waitingForFighter;
  const clockRunning = boutClock?.status === 'running';
  const canScore = scoringEnabled && !clockRunning;
  // The protest button is live longer than card entry: paused, between rounds, after the end.
  const protestLive = protestButtonLive({
    boutStatus,
    lockedAt: match.lockedAt ?? null,
    eventOver: match.eventOver,
  });
  const clockTimeMs = clockState?.activeMs ?? null;

  // Phase time limit (ms) — drives the corrections drawer's display-anchored
  // time adjust. Null in count-up mode or when no limit is configured.
  const limitSeconds = effectiveTimeLimitSeconds(
    matchFormat,
    match.phaseType ?? undefined,
    match.matchNumberLabel,
  );
  const limitMs =
    matchFormat.timerMode === 'countdown' && limitSeconds !== null ? limitSeconds * 1000 : null;

  // Which side (if any) has won by reaching the point cap, or in a venues bout
  // the venue limit (`decidedSide`) — drives the gold score highlight.
  // Reverse-aware (in reverse scoring, hitting 0 loses).
  // Reads the provisional score on purpose: it only paints a numeral gold, and
  // a referee needs to see the cap coming while the tablet is offline. It
  // cannot end a bout: the result overlay opens on the CLOCK being ended, and
  // only "End match" ends the clock. `series` says how far under zero each
  // side went in a bout that counts down: with both at zero, one has won. Every
  // rule of the end here asks with the edition of the bout's own version.
  const edition = editionOf(match);
  // Under survivor (both team ids set, as the server's End reads it) the cap is hidden.
  const survivorEnd = survivorEndOf(match, matchFormat);
  const capWinnerSide = decidedSide(series, match, matchFormat, edition, survivorEnd);
  const reverseScoring = matchFormat.scoringDirection === 'reverse_zero_loses';

  // "End match" is taken on the tablet (ruling 11), so the two refusals the
  // server gives a level bout are given here first (`endRefusedOnPad`). No End
  // of a best-of bout comes here: the controls and the resume warning end its
  // ROUND (`rounds.endRound`), and the series ends by its rounds. Declared
  // above its callers: a handler a prop reaches before its declaration makes
  // the React Compiler skip this whole component, and its lint with it.
  function endMatch() {
    const refused = endRefusedOnPad({
      matchFormat,
      phaseType: match.phaseType ?? undefined,
      matchNumberLabel: match.matchNumberLabel,
      elapsedMs: clockAtTap(clockState) ?? 0,
      score: series,
      levelStepsTaken: levelSteps,
      survivorEnd,
      edition,
    });
    if (refused) setClockError(endRefusalMessage(refused, t));
    // The End carries the score it is pressed on, for the result screen.
    else
      void onClockAction('end', false, pressedOn(series, matchFormat, match, edition, survivorEnd));
  }

  // The controls' clock buttons. "End match" before the cap or the time is asked
  // about first (`end-guard.ts`). It reads the score on the screen, unsent hits
  // included, because that is the score the official ends the bout on. The
  // resume warning's own End does not come here: it is already the answer to
  // a question.
  const onControlsClockAction = (action: Parameters<typeof onClockAction>[0]) => {
    const early =
      action === 'end' &&
      endIsEarly(
        matchFormat,
        match.phaseType ?? undefined,
        match.matchNumberLabel,
        clockAtTap(clockState) ?? 0,
        series,
        edition,
        survivorEnd,
      );
    if (early) setPendingEnd(true);
    else if (action === 'end') endMatch();
    else void onClockAction(action);
  };

  // The result is the tablet's own until the server's row says "completed":
  // the score the End was pressed on, and its leader. Never an old row of the
  // server, and never a score that moves while the queue goes out (ruling 11).
  const unconfirmed = resultUnconfirmed(match.status, boutClock?.status ?? 'idle');
  const ownResult = tabletResult(
    padClock.endScore,
    pressedOn(series, matchFormat, match, edition, survivorEnd),
  );
  // A board at 0 - 0 that a fighter won (a bout that counts down): the
  // tablet's own result names that fighter, as the server's row will. A
  // series decided here is won by its rounds (`series.decided`); naming it
  // here means the result screen never has to guess a winner from a score.
  const ownWinner = seriesDecided
    ? (series.decided?.winnerColor ?? undefined)
    : tabletWinner(ownResult);
  // Why the bout ended, for the result screen: the tablet's own reason while
  // its result is not confirmed (an End at the doubles limit), then the
  // server's. A decided series says its rounds, never its last round's reason.
  const ownReason = seriesDecided ? null : (ownResult.endReason ?? null);
  const resultReason = unconfirmed ? ownReason : (match.endReason ?? null);
  // The two side keys and the winner's, a Fighter or a team: the server's, or the tablet's own.
  const sideIds = resultSides(match, { unconfirmed, winner: ownWinner });
  // A series decided on this tablet is said by its rounds won (operator,
  // 2026-10-10): the last round's score alone names no winner of the bout.
  // A decided series is said by its ROUNDS WON, not confirmed and confirmed
  // alike: the last round's points name no winner of the bout, and one screen
  // must not change its number when the server confirms it.
  const serverResult = { red: match.redScore, blue: match.blueScore };
  const shownResult = seriesDecided
    ? { red: series.redRoundWins, blue: series.blueRoundWins }
    : unconfirmed
      ? ownResult
      : serverResult;

  // The oldest row of this bout the server refused that holds its bout (a
  // press, a hit, a card): said at the clock, with the way out. The rows of
  // this bout wait behind it until the inbox acts.
  const heldPressNotice = heldRowNotice(padClock.heldRows.find(holdsItsBout), t, plan.duels);

  // A hit or a card was written on the tablet. The press reads nothing from
  // the server (ruling 316): the engine says the new count, which shows the
  // hit as provisional, and the ONE read of the server per scored hit
  // follows the end of its send (`useSendEnded`, below and in the page).
  const moveSequenceOn = useCallback(() => setNextSequence((n) => n + 1), []);

  // Clearing (voiding) the last exchange also recomputes the score, but
  // must NOT advance the local sequence counter (no new exchange).
  const forgetRounds = rounds.forget;
  const handleExchangeVoided = useCallback(() => {
    forgetRounds();
    setRefreshKey((k) => k + 1);
    onRefresh();
  }, [onRefresh, forgetRounds]);
  // One undo for the controls and the round-break screen.
  const undo = useUndoLast({
    apiUrl,
    matchId: match.id,
    syncEngine,
    t,
    refreshExchanges: scoring.refreshExchanges,
    onUndone: handleExchangeVoided,
    duels: plan.duels,
    scope: `${series.round}/${String(series.awaitingStart)}`,
    once: series.awaitingStart,
    describe: (entry) => entryLine(entry, { scoring, match, config: scoringConfig, t }),
    sequence: nextSequence,
  });
  // No press waits for the send (ruling 316): the lists are read again when it
  // has ended. The page reads the bout itself then.
  const readListsAgain = useCallback(() => setRefreshKey((k) => k + 1), []);
  useSendEnded(syncEngine, readListsAgain);

  const submit = useScoringSubmit({
    matchId: match.id,
    nextSequence,
    clockTimeMs,
    sides: { red: match.redTeamId ?? null, blue: match.blueTeamId ?? null },
    bout: boutNames(match),
    round: series.round,
    syncEngine,
    onExchangeRecorded: moveSequenceOn,
  });

  // Spacebar shortcut: toggles the primary clock action when no input
  // is focused, the drawer isn't open, and no modal is up. D and U press the
  // Double and the Undo buttons under the same guards (`lib/pad-keys.ts`).
  //
  // A LAYOUT effect: the listener that knows the new clock is on the window
  // before the screen that shows it is painted. As a plain effect it was put
  // there a moment after the paint, and a Space in that moment was judged by
  // the clock from before: a Resume behind the result of a decided series, a
  // Start on a bout whose halted clock had just been read.
  useLayoutEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.code !== 'Space' && !isPadLetter(e)) return;
      if (e.repeat) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (drawerOpen) return;
      // A locked bout shows no clock button: the key presses none either.
      if (match.lockedAt) return;
      // Any open modal blocks the shortcut. Asked of the DOM rather than
      // tracked as state because the dialogs are owned by children (the
      // no-exchange reason picker in ScoringCenterControls, the reset-clock
      // confirm next to it) — lifting each one's open flag up here would mean
      // this guard silently misses the next dialog anyone adds. Every shared
      // primitive (Modal, ConfirmDialog, PromptDialog) portals to <body> with
      // this exact pair of attributes.
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      if (isPadLetter(e)) {
        if (pressButtonOf(e.code, document)) e.preventDefault();
        return;
      }
      const status = boutClock?.status ?? 'idle';
      const action: 'start' | 'halt' | 'resume' | null =
        status === 'idle'
          ? 'start'
          : status === 'running'
            ? 'halt'
            : status === 'halted'
              ? 'resume'
              : null;
      if (!action) return;
      e.preventDefault();
      void onClockAction(action);
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [boutClock?.status, drawerOpen, match.lockedAt, onClockAction]);

  const redName = match.redFighterName ?? t('scoring.lice.red');
  const blueName = match.blueFighterName ?? t('scoring.lice.blue');
  const events = useBoutEvents({
    scoring,
    redName,
    blueName,
    redSideId: sideIds.redSideId,
    blueSideId: sideIds.blueSideId,
    config: scoringConfig,
  });
  const pressesWaiting = padClock.pressesWaiting > 0 || padClock.heldPresses.length > 0;
  // "Change fighter" (call 8): a team with a named member, live at a halt of a bout in play.
  const changeLive = changeFighterLive(boutStatus, boutClock?.status, !!match.lockedAt);
  // The swap cue (slice 3a): the light at a halt here, the beep in the centre column.
  const swapCue = useSwapCue({
    match,
    matchFormat,
    series,
    levelSteps,
    answers: swapAnswers.answers,
    scoring,
    boutStatus,
    clock: boutClock,
    locked: !!match.lockedAt,
    afterblowMode: scoringConfig.afterblowMode,
    tapRef: swapTap,
  });
  const changeFighterOf = (corner: PickerCorner) =>
    namedCorners(match).includes(corner) && (
      <ChangeFighterButton
        teamName={corner === 'red' ? redName : blueName}
        live={fighterButtonLive(changeLive, plan, series.awaitingStart)}
        due={swapCue.light[corner] !== null}
        label={fighterButtonLabel(plan)}
        onTap={() => void whoStarts.askChange(corner, { plan, round: series.round })}
      />
    );
  // "Duel lost" (call 40): every team side of a series of duels, named or not; live as the halt's
  // other button is.
  const duelLostOf = (corner: PickerCorner) =>
    plan.duels && (corner === 'red' ? match.redTeamId : match.blueTeamId) ? (
      <DuelLostButton
        teamName={corner === 'red' ? redName : blueName}
        duel={series.round}
        outcome={lossOutcomeOf(corner, series, plan)}
        live={fighterButtonLive(changeLive, plan, series.awaitingStart)}
        onConfirm={() => duelLost.loseAtHalt(corner, series)}
      />
    ) : undefined;
  const swapDoneOf = (corner: PickerCorner) =>
    swapDoneCorners(match, matchFormat).includes(corner) && (
      <SwapDoneButton
        matchId={match.id}
        teamName={corner === 'red' ? redName : blueName}
        due={swapCue.light[corner]}
        reread={swapAnswers.reread}
        onFailed={() => setClockError(t('pad.swap.notSaved'))}
      />
    );
  // The closed round the bout stands on, at a round break: the server's own
  // record of it (`rounds_json`), or the tablet's while the server has none.
  const closedRound = series.closed.find((round) => round.round === series.round) ?? null;
  // A round "End round" closed stays closed after an undo: the screen stays up, and says so.
  const undone =
    undo.took && closedRound?.onTime
      ? roundStaysClosed(undo.took.label, series.round, t, plan.duels)
      : null;
  const roundWinner = closedRound?.winnerColor
    ? {
        name: closedRound.winnerColor === 'red' ? redName : blueName,
        hex: sideStyle(scoringConfig, closedRound.winnerColor).border,
      }
    : null;
  // The pad's one protest tap: both columns, the round break and the result screen.
  // Its double-tap guard is per corner: a second tap of a corner while its
  // protest is being written is ignored, and a tap of the other corner is
  // written too, with its own number (`protestTap` names the races). A protest
  // is tapped while the clock runs too, so its time is read at the tap.
  const tapProtest = useProtestTap({
    match,
    nextSequence,
    submit,
    clockTimeMs: () => clockAtTap(clockState),
    syncEngine,
    onRecorded: moveSequenceOn,
    onNoFighter: () => setClockError(t('pad.corrections.boutSideMissing')),
  });
  const protestPair: ProtestPairProps = {
    redName,
    blueName,
    count: (corner) =>
      scoring.protestCountFor(corner === 'red' ? sideIds.redSideId : sideIds.blueSideId),
    limit: protestRulesOf(scoringConfig.display).limit,
    live: protestLive,
    onTap: (corner) =>
      void tapProtest(corner).catch(() => setClockError(t('scoring.lice.hitNotSaved'))),
  };

  return (
    <div className="flex flex-1 flex-col bg-background" onClickCapture={doubleTap.stop}>
      <MatchHeader
        matchId={match.id}
        matchCode={match.roundCode ?? match.matchNumberLabel}
        tournamentName={match.tournamentName ?? null}
        poolName={match.poolName ?? null}
        roundToken={match.roundToken ?? null}
        liceName={match.liceName ?? null}
        redName={redName}
        blueName={blueName}
        config={scoringConfig}
        liceId={match.liceId ?? null}
        backHref={backHref}
        buildMatchHref={buildMatchHref}
        externalDisplayUrl={externalDisplayUrl ?? null}
        previous={previousMatch}
        next={nextMatch}
        onOpenCorrections={() => setDrawerOpen(true)}
        roundsRun={isBestOf}
        plan={plan}
        bestOf={bestOf}
        currentRound={series.round}
        redRoundWins={series.redRoundWins}
        blueRoundWins={series.blueRoundWins}
        venues={venuesCounterOnPad(match, matchFormat, series.redVenuesWon + series.blueVenuesWon)}
        onPiste={onPisteOfSides(match, scoring.lineups)}
      />

      {match.lockedAt && (
        <div className="mx-4 mt-3 flex flex-col items-center gap-2 rounded-xl border border-warning/40 bg-warning/10 px-4 py-3 text-center text-sm font-bold text-warning">
          <span>{t('scoring.corrections.matchLocked')}</span>
          {unlockError && <span className="text-xs font-normal text-danger">{unlockError}</span>}
          <button
            type="button"
            disabled={unlockBusy}
            onClick={() => void handleUnlock()}
            className="min-h-[44px] rounded-lg border-2 border-warning bg-warning/15 px-4 py-2 text-sm font-bold text-warning hover:bg-warning/30 disabled:opacity-40"
          >
            ↻ {unlockBusy ? t('scoring.match.reopening') : t('scoring.match.reopen')}
          </button>
        </div>
      )}

      {/* A side is still to come: the bout takes nothing until both Fighters are on it. */}
      {waitingForFighter && (
        <div
          role="status"
          data-testid="bout-waiting-for-fighter"
          className="mx-4 mt-3 rounded-xl border border-warning/40 bg-warning/10 px-4 py-3 text-center text-sm font-bold text-warning"
        >
          {t('pad.match.waitingForFighter')}
        </div>
      )}

      {/* The whole bout came off the tablet: the server could not be reached.
          Said with the DAY of the copy, because a copy can be a day old
          (operator ruling 10), and before anything is scored on it. */}
      {readFromTabletAt !== null && (
        <div
          role="status"
          data-testid="bout-from-tablet"
          className="mx-4 mt-3 rounded-xl border border-warning/40 bg-warning/10 px-4 py-2 text-center text-xs font-bold text-warning"
        >
          {t('scoring.match.fromTablet', {
            when: new Date(readFromTabletAt).toLocaleString(locale, {
              weekday: 'long',
              day: 'numeric',
              month: 'long',
              hour: '2-digit',
              minute: '2-digit',
            }),
          })}
        </div>
      )}

      {/* The buttons below are not the bout's own as the server just said
          (`rulesOnPad`). Said out loud because the alternative this replaced
          was the federal default arming itself in silence — and a referee
          cannot tell +2 from +3 by looking at a button that says +2. */}
      {configStale && (
        <div className="mx-4 mt-3 rounded-xl border border-warning/40 bg-warning/10 px-4 py-2 text-center text-xs font-bold text-warning">
          {t('scoring.match.configFromCache')}
        </div>
      )}

      {/* The server now has this bout on another copy of its rules than the screen showed: an
          online Start took the Tournament's, or the desk changed a bout not started. The
          buttons already follow it; the referee is told why they changed. */}
      {rulesChanged && (
        <div
          role="status"
          className="mx-4 mt-3 rounded-xl border border-warning/40 bg-warning/10 px-4 py-2 text-center text-xs font-bold text-warning"
        >
          {t('scoring.pad.rulesChanged')}
        </div>
      )}

      <BlindOrdersButton
        blind={blind}
        match={match}
        scheduled={boutStatus === 'scheduled' && !match.lockedAt}
      />

      <PresentationControl
        match={match}
        boutStatus={boutStatus}
        online={networkStatus === 'online' && readFromTabletAt === null}
        ordersRevealed={blind.pair !== null}
        apiUrl={apiUrl}
        onStep={onPresented}
        readBout={onRefresh}
        readLists={readListsAgain}
      />

      {/* Three-column scoring layout — RED | centre | BLUE */}
      {/* Under 860px the three do not fit side by side: the centre goes on top, over red and blue. */}
      <div className="mx-auto grid w-full max-w-(--pad-width) flex-1 grid-cols-2 grid-rows-[auto_1fr] gap-2 px-3 py-2 min-[860px]:grid-rows-1 min-[860px]:grid-cols-[minmax(260px,1fr)_minmax(280px,360px)_minmax(260px,1fr)] pad-lg:grid-cols-[minmax(0,1fr)_480px_minmax(0,1fr)] pad-xl:grid-cols-[minmax(0,1fr)_620px_minmax(0,1fr)]">
        <ScoringColumn
          // A new column per bout: a penalty list left open must not wait on the next one.
          key={`red-${match.id}`}
          side="red"
          matchId={match.id}
          protestLive={protestLive}
          onProtestTap={tapProtest}
          nextSequence={nextSequence}
          syncEngine={syncEngine}
          boutSide={redSide}
          fighterName={redName}
          club={match.redClub ?? null}
          teamColour={match.redColour ?? null}
          score={redScore}
          provisionalDelta={series.redQueued}
          reachedCap={capWinnerSide === 'red'}
          unconfirmed={readFromTabletAt !== null}
          leading={capWinnerSide === null && !reverseScoring && redScore > blueScore}
          readOnly={!!match.lockedAt}
          pointCap={padPointCap(matchFormat, survivorEnd)}
          reverse={reverseScoring}
          config={scoringConfig}
          scoringEnabled={scoringEnabled}
          canScore={canScore}
          clockTimeMs={clockTimeMs}
          submit={submit}
          onPenaltyRecorded={moveSequenceOn}
          scoring={scoring}
          changeFighter={changeFighterOf('red')}
          duelLost={duelLostOf('red')}
          swapDone={swapDoneOf('red')}
        />

        <ScoringCenterControls
          matchStatus={match.status}
          readOnly={!!match.lockedAt}
          endReason={match.endReason ?? null}
          matchFormat={matchFormat}
          phaseType={match.phaseType ?? undefined}
          matchNumberLabel={match.matchNumberLabel}
          config={scoringConfig}
          redName={redName}
          blueName={blueName}
          redSideId={sideIds.redSideId}
          blueSideId={sideIds.blueSideId}
          redColour={match.redColour ?? null}
          blueColour={match.blueColour ?? null}
          canScore={canScore}
          startBlocked={waitingForFighter}
          clockState={boutClock}
          clockLoading={clockLoading || whoStarts.pressing}
          clockError={clockError}
          pressesWaiting={pressesWaiting}
          heldPressNotice={heldPressNotice}
          onClockAction={onControlsClockAction}
          submit={submit}
          scoring={scoring}
          events={events}
          isBestOf={isBestOf}
          currentRound={series.round}
          redRoundWins={series.redRoundWins}
          blueRoundWins={series.blueRoundWins}
          doubles={series.doubles}
          doublesLimit={series.doublesLimit}
          inSuddenDeath={inSuddenDeath}
          swapBout={swapCue.bout}
        />

        <ScoringColumn
          key={`blue-${match.id}`}
          side="blue"
          matchId={match.id}
          protestLive={protestLive}
          onProtestTap={tapProtest}
          nextSequence={nextSequence}
          syncEngine={syncEngine}
          boutSide={blueSide}
          fighterName={blueName}
          club={match.blueClub ?? null}
          teamColour={match.blueColour ?? null}
          score={blueScore}
          provisionalDelta={series.blueQueued}
          reachedCap={capWinnerSide === 'blue'}
          unconfirmed={readFromTabletAt !== null}
          leading={capWinnerSide === null && !reverseScoring && blueScore > redScore}
          readOnly={!!match.lockedAt}
          pointCap={padPointCap(matchFormat, survivorEnd)}
          reverse={reverseScoring}
          config={scoringConfig}
          scoringEnabled={scoringEnabled}
          canScore={canScore}
          clockTimeMs={clockTimeMs}
          submit={submit}
          onPenaltyRecorded={moveSequenceOn}
          scoring={scoring}
          changeFighter={changeFighterOf('blue')}
          duelLost={duelLostOf('blue')}
          swapDone={swapDoneOf('blue')}
        />
      </div>

      <PadBottomBar
        events={events}
        scoring={scoring}
        redColour={match.redColour ?? null}
        blueColour={match.blueColour ?? null}
        undo={undo}
        readOnly={!!match.lockedAt}
        clockState={boutClock}
        clockLoading={clockLoading || whoStarts.pressing}
        pressesWaiting={pressesWaiting}
        onClockAction={onControlsClockAction}
        isBestOf={isBestOf}
        duels={plan.duels}
        onEndRound={rounds.endRound}
        capReached={capWinnerSide !== null}
        matchFormat={matchFormat}
        phaseType={match.phaseType ?? undefined}
        matchNumberLabel={match.matchNumberLabel}
        levelPending={levelPending}
        onAdvanceLevelResolution={takeLevelStep}
      />

      <MatchCorrectionsDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        matchId={match.id}
        apiUrl={apiUrl}
        online={networkStatus === 'online'}
        locked={Boolean(match.lockedAt)}
        sideMissing={waitingForFighter}
        timerMode={matchFormat.timerMode}
        elapsedMs={clockState?.activeMs ?? 0}
        limitMs={limitMs}
        redName={redName}
        blueName={blueName}
        sides={match}
        nextSequence={nextSequence}
        clockTimeMs={clockTimeMs}
        syncEngine={syncEngine}
        bout={submit.bout}
        round={submit.round}
        onCardQueued={() => {
          doubleTap.arm();
          moveSequenceOn();
        }}
        correction={{
          door: correctionDoor({
            boutStatus,
            endReason: match.endReason ?? null,
            eventOver: match.eventOver,
            awaitingStart: series.awaitingStart,
            duels: plan.duels,
            online: networkStatus === 'online',
            boutWaits: scoring.boutWaits,
          }),
          redScore,
          blueScore,
        }}
        decision={{
          shut: decisionShut({
            boutStatus,
            endReason: match.endReason ?? null,
            eventOver: match.eventOver,
            online: networkStatus === 'online',
          }),
          decided: isDecided(match.endReason),
        }}
        forfeitAsks={forfeitAsksOnPad(heldConfig)}
        phaseType={match.phaseType}
        config={scoringConfig}
        scoring={scoring}
        forfeitDisabled={
          (match.status !== 'running' && match.status !== 'paused') || !!match.lockedAt
        }
        onDone={() => {
          onRefresh();
          setRefreshKey((k) => k + 1);
        }}
      />

      <AskFirstDialog
        open={askReopen}
        onClose={() => setAskReopen(false)}
        onConfirm={() => {
          setAskReopen(false);
          void onClockAction('reopen', true);
        }}
        title={t('scoring.decision.reopenTitle')}
        message={t('scoring.decision.undoneByReopen')}
        confirmLabel={t('scoring.clock.reopen')}
      />

      {/* Resume guard: the ruleset says the clock shouldn't restart at zero
          remaining / inside the soft zone — the operator decides. */}
      <ResumeGuardDialog
        open={pendingResume !== null}
        endsRound={isBestOf}
        duels={plan.duels}
        onClose={() => setPendingResume(null)}
        onContinue={() => {
          const action = pendingResume;
          setPendingResume(null);
          if (action) void onClockAction(action, true);
        }}
        onEnd={() => {
          setPendingResume(null);
          if (isBestOf) {
            rounds.endRound();
          } else {
            endMatch();
          }
        }}
      />

      <EndEarlyDialog
        open={pendingEnd}
        onClose={() => setPendingEnd(false)}
        onEndMatch={() => {
          setPendingEnd(false);
          endMatch();
        }}
      />

      {/* Best-of round break: a round ended without clinching the match — show
          the round result and let the operator start the next round (resets the
          clock, and the score to the round's start). Mutually exclusive with the final-result overlay
          (a clinched round ends the clock instead of awaiting). The ROUND's
          winner, from the closed round — not the match's. The score is the
          round view's: at a break it stands on the closed round. "Start round"
          is a row of the queue: the screen closes at the tap, or for a team
          bout once "Who starts?" over it is answered (Cancel leaves it up). */}
      <RoundBreakDialog
        open={isBestOf && series.awaitingStart && boutClock?.status !== 'ended'}
        plan={plan}
        round={series.round}
        winner={roundWinner}
        redScore={redScore}
        blueScore={blueScore}
        redRoundWins={series.redRoundWins}
        blueRoundWins={series.blueRoundWins}
        redColor={sideStyle(scoringConfig, 'red').border}
        blueColor={sideStyle(scoringConfig, 'blue').border}
        unconfirmed={closedRound?.by === 'tablet'}
        error={clockError}
        undo={undo}
        undone={undone}
        protests={protestPair}
        onStart={rounds.startNextRound}
      />

      {/* "Who starts?": after the round break, so it opens over it. */}
      <WhoStartsDialog picker={whoStarts} />
      <SwapDueDialog picker={whoStarts} />
      <BlindOrderDialog blind={blind} />

      {/* End-of-match review: winner, score, and how the bout got there. */}
      {boutClock?.status === 'ended' && !resultDismissed && (
        <MatchResultOverlay
          redName={redName}
          blueName={blueName}
          redSideId={sideIds.redSideId}
          blueSideId={sideIds.blueSideId}
          redColour={match.redColour ?? null}
          blueColour={match.blueColour ?? null}
          unconfirmed={unconfirmed}
          redScore={shownResult.red}
          blueScore={shownResult.blue}
          rounds={seriesDecided ? series.closed : undefined}
          duels={plan.duels}
          winnerSideId={sideIds.winnerSideId}
          endReason={roundEndReason(match.roundsJson, series.round, match.endReason)}
          resultReason={resultReason}
          roundsRun={isBestOf}
          currentRound={series.round}
          scoringConfig={scoringConfig}
          matchFormat={matchFormat}
          phaseType={match.phaseType}
          clockState={boutClock}
          scoring={scoring}
          protestLive={protestLive}
          onProtest={protestPair.onTap}
          nextMatch={nextMatch}
          nextMatchHref={
            nextMatch ? (buildMatchHref ?? ((id: string) => `/matches/${id}`))(nextMatch.id) : null
          }
          onClose={() => setResultDismissed(true)}
        />
      )}
    </div>
  );
}

// ── Fallback view ─────────────────────────────────────────────────

interface NoMatchViewProps {
  mode?: 'lice' | 'match';
}

export function NoMatchView({ mode = 'lice' }: NoMatchViewProps) {
  const { t } = useI18n();
  return (
    <main
      id="main-content"
      className="flex min-h-screen items-center justify-center p-8 text-center"
    >
      <div className="max-w-md">
        <h1 className="text-2xl font-bold text-foreground">
          {mode === 'match' ? t('scoring.match.unavailableTitle') : t('scoring.lice.noMatchTitle')}
        </h1>
        <p className="mt-3 text-muted">
          {mode === 'match'
            ? t('scoring.match.unavailableBody')
            : t('scoring.lice.noMatchDescription')}
        </p>
      </div>
    </main>
  );
}

/**
 * The bout was never read, because no read reached the server. Not `NoMatchView`:
 * "deleted or rescheduled" is a guess the page cannot make with no answer. The
 * page reads again by itself when the network is back; Retry is for the
 * official who will not wait. Inside the page's own `main`, so it opens none.
 */
export function BoutNotLoadedView({ onRetry }: { onRetry: () => void }) {
  const { t } = useI18n();
  return (
    <div
      role="status"
      data-testid="bout-not-loaded"
      className="flex flex-1 items-center justify-center p-8 text-center"
    >
      <div className="max-w-md">
        <h1 className="text-2xl font-bold text-foreground">{t('scoring.match.notLoadedTitle')}</h1>
        <p className="mt-3 text-muted">{t('scoring.match.notLoadedBody')}</p>
        <button
          type="button"
          onClick={onRetry}
          className="mt-6 min-h-[44px] rounded-lg border-2 border-border bg-surface px-6 py-2 text-sm font-bold text-foreground hover:bg-border"
        >
          {t('scoring.lice.retry')}
        </button>
      </div>
    </div>
  );
}
