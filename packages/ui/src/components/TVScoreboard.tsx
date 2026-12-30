'use client';

/**
 * TVScoreboard — read-only three-column scoreboard for the public
 * TV / projector display.
 *
 * Mirrors the redesigned referee scoreboard from
 * `apps/web-staff/src/components/MatchView.tsx` but strips every
 * interactive control (no scoring buttons, no penalty picker, no
 * clock controls, no drawer, no spacebar). Typography is scaled up
 * significantly so the score is legible from across a sports hall.
 *
 * Auto-rollover: 5 seconds after a bout is over, it calls `onBoutOver`
 * so the projection self-services between bouts, with no page load.
 * Re-opening the match from admin cancels the rollover. No next match →
 * stays on the endcard.
 *
 * Used by the two public display routes of `apps/web-public` and by the
 * organiser's popup (`apps/web-admin/app/display`).
 */

import type * as React from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { OnPiste } from '@myclash/types/lineups';
import type { Translator } from '../types/translator';
import { onPisteLabel } from '../on-piste';
import {
  DEFAULT_MATCH_FORMAT_CONFIG,
  DEFAULT_SCORING_CONFIG,
  displayClockMs,
  formatClockMs,
  getEffectiveVenuesPerRound,
  protestRulesOf,
  resolveMatchWinner,
  runsRounds,
  shouldWarnClock,
} from '@myclash/types';
import { scoreIdentityOf } from '@myclash/types/screen-board';
import { tvBoardOf, tvPlanOf } from '../tv-plan';
import { DuelPill } from './DuelPill';
import { useLiveMatch, type DisplayMatch, type Penalty } from '../hooks/useLiveMatch';
import { isFreshnessAlarming, type Freshness } from '../hooks/realtime-freshness';
import { ScoreNumeral } from '../motion/ScoreNumeral';
import { useShownStep } from '../hooks/useShownStep';
import { useWakeLock } from '../hooks/useWakeLock';
import { FreshnessChip } from './FreshnessChip';
import type {
  ClockEvent,
  ExchangeRow,
  MatchProtest,
  MatchScoreCorrection,
} from '../types/match-events';
import type { PresentationShowSlot } from '../types/presentation-slot';
import type { TeamShow, TeamShowBoard } from '../types/team-show-slot';
import { sideStyle, legibleOn } from '../utils/side-color';
import { buildUnifiedTimeline } from '../utils/exchange-timeline';
import { isRowOfSide } from '../utils/row-side';
import { roundLabel } from '../utils/round-label';
import { boutIsOver } from '../utils/bout-is-over';
import { venuesWonInRound } from '../utils/venues-won';
import { statusLabelKey } from '../utils/status-label';
import { buildBoutFlow, roundEndReason } from '../utils/bout-flow';
import { BoutFlowChart } from './BoutFlowChart';
import { MatchTimeline } from './MatchTimeline';
import { TeamChip } from './team-chip';
import { TvProtestChip } from './TvProtestChip';

export interface TVScoreboardProps {
  /** The caller's translator. See src/types/translator.ts for why it is a prop. */
  t: Translator;
  matchId: string;
  apiBaseUrl: string;
  supabaseClient: SupabaseClient;
  /** Seconds the endcard stays visible before the screen moves to the
   *  next match. Defaults to 5 per operator request. */
  rolloverDelaySeconds?: number;
  /**
   * The bout is over and its countdown reached zero: the screen moves on. Called
   * once, with the next bout on the piste. Each screen moves in its own way (the
   * piste TV reads its piste again, the others go to the next bout's address),
   * and none may LOAD a page: a load ends fullscreen (quick win T5).
   *
   * A screen that keeps its address (the piste TV) then hands this component
   * the next bout's id, and the bout before it stays drawn until the next one
   * is read: no spinner between bouts. A screen that changes address is
   * mounted again by the router, and shows the spinner for one read.
   */
  onBoutOver: (nextMatchId: string) => void;
  /**
   * A number the screen changes to have the bout read again at once. The piste
   * TV changes it when its piste stops naming a bout that is over: with the live
   * channel down the scoreboard would hear of the end only at its next poll.
   */
  rereadSignal?: number;
  /**
   * Fallback poll interval (ms) for surfaces whose realtime WebSocket may
   * not connect (e.g. the cross-origin admin external display under
   * `--dev-certs`). Omit to rely on realtime alone (same-origin public
   * display).
   */
  pollMs?: number;
  /**
   * Swap the red/blue fighter columns (and the header name order) so the
   * display reads correctly on a TV facing the audience — the operator's
   * left becomes the spectator's right. Default false; the external
   * display defaults it on.
   */
  mirror?: boolean;
  /**
   * The team lines (`TeamShowLines` from `@myclash/ui/team-show`): "next" in each corner, the leg
   * and the swap countdown under the clock (slice 4b). A component, so the root barrel carries
   * none of their code (call 28). Required: an optional slot would be a silent opt-out on the
   * next screen someone adds. Null draws none (a test).
   */
  teamShow: TeamShow | null;
  /**
   * The presentation of a bout's two Fighters or two teams (`PresentationShow` from
   * `@myclash/ui/presentation`, rulings 1824 and 1827), drawn in place of the scoreboard for as long as the
   * table referee presents them. A component and required, for the same two reasons as `teamShow`.
   */
  presentation: PresentationShowSlot | null;
  /**
   * The screen around the scoreboard had something else on it (the piste TV's waiting card), so the
   * first bout here is no page load: a presentation that brings it plays its first movement.
   */
  joinsLive?: boolean;
  className?: string;
}

const CARD_COLORS = ['yellow', 'red', 'black'] as const;
const CARD_CHIP_BG: Record<(typeof CARD_COLORS)[number], string> = {
  yellow: 'bg-yellow-400 text-yellow-950',
  red: 'bg-red-600 text-white',
  black: 'bg-gray-900 text-white border border-gray-600',
};

// Circular stage art (fighter photo, club logo). Tailwind v4 has no @theme
// namespace for h-/w-, so these can't be --text-stage-* siblings in theme.css —
// they live here instead, as the single owner of both diameters. Same rule as
// that scale: cap ÷ 19.2 as the vw slope, so each hits its cap at 1920px wide.
const STAGE_AVATAR = 'h-[clamp(3rem,6.67vw,8rem)] w-[clamp(3rem,6.67vw,8rem)]';
const STAGE_CLUB_LOGO = 'h-[clamp(2rem,4.17vw,5rem)] w-[clamp(2rem,4.17vw,5rem)]';

/** The header's counters (rounds, duels, venues): one pill box. */
const PILL =
  'rounded-full border-2 border-sky-300 bg-sky-50 px-4 py-1 text-base font-bold tabular-nums text-sky-700';

/**
 * The screen learned from elsewhere that its bout changed (the piste TV: its
 * piste names another bout). Read the bout now, not at the next poll. A new
 * bout on the same screen is no signal: only a change of the number is.
 */
function useRereadOn(signal: number | undefined, refresh: () => Promise<void>) {
  const seen = useRef(signal);
  useEffect(() => {
    if (signal === seen.current) return;
    seen.current = signal;
    void refresh();
  }, [signal, refresh]);
}

/** A team bout: a side carries its team (or 'unknown', its roster not read). */
const isTeamBout = (match: DisplayMatch) => match.redTeam != null || match.blueTeam != null;

export function TVScoreboard({
  matchId,
  apiBaseUrl,
  supabaseClient,
  rolloverDelaySeconds = 5,
  onBoutOver,
  rereadSignal,
  pollMs,
  mirror = false,
  teamShow: TeamLines,
  presentation: Presentation,
  joinsLive = false,
  className,
  t,
}: TVScoreboardProps): React.ReactElement | null {
  // A TV runs all day with nobody at its keyboard: the screen must not sleep.
  useWakeLock();
  // `connected` deliberately not read: it is a boolean about the SOCKET, and
  // this board asks about the DATA. A polling surface reports connected:false
  // while being perfectly fresh, which is exactly the ambiguity that let a dead
  // websocket look healthy here for weeks.
  const live = useLiveMatch(apiBaseUrl, matchId, supabaseClient, pollMs);
  const { match, penalties, corrections, protests, exchanges, clock, elapsedMs } = live;
  const { loadError, freshness, refresh } = live;

  // ── Auto-rollover state machine ────────────────────────────────
  // When the clock transitions INTO 'ended', start a countdown.
  // When it transitions OUT of 'ended' (e.g., organizer re-opens),
  // cancel the countdown. When it reaches 0 and we have a next
  // match, tell the screen (`onBoutOver`): it moves on without a page load.
  const [countdownRemaining, setCountdownRemaining] = useState<number | null>(null);
  const clockStatus = clock?.status ?? 'idle';
  const nextMatchId = match?.nextMatchId ?? null;

  // A bout a correction reopened is not over, and the screen stays on it.
  const boutOver = boutIsOver(match?.status, clockStatus);

  useRereadOn(rereadSignal, refresh);

  const shown = useShownStep({ matchId, live, joinsLive });
  const step = Presentation && shown.step;

  useEffect(() => {
    if (!boutOver) {
      setCountdownRemaining(null);
      return;
    }
    // No next match → stay on endcard, no countdown.
    if (!nextMatchId) {
      setCountdownRemaining(null);
      return;
    }
    setCountdownRemaining(rolloverDelaySeconds);
    const interval = setInterval(() => {
      setCountdownRemaining((prev) => {
        if (prev === null) return null;
        if (prev <= 1) {
          clearInterval(interval);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(interval);
  }, [boutOver, nextMatchId, rolloverDelaySeconds]);

  // At zero the screen is told, once, and the countdown line goes away. Told
  // from an effect, not from the updater above: React may run an updater twice.
  // `boutOver` is asked again: a reopen can land in the render of the last tick.
  useEffect(() => {
    if (countdownRemaining !== 0 || !boutOver || !nextMatchId) return;
    setCountdownRemaining(null);
    onBoutOver(nextMatchId);
  }, [countdownRemaining, boutOver, nextMatchId, onBoutOver]);

  // Alarm debounce. The channel acks SUBSCRIBED on a handshake that lands
  // AFTER the initial HTTP fetch, so a realtime-only surface is briefly
  // not-live on every single load. Wait a grace period before alarming; if the
  // state is still alarming after it, it is real — dropped mid-bout, or a
  // socket that never connects and would otherwise go silently stale, which is
  // the gap this cue exists to close.
  //
  // Keyed on `freshness.kind`, not on the object: `deriveFreshness` returns a
  // fresh object every render (this component re-renders ~20x/s off the clock
  // ticker) and depending on it would restart the timer forever.
  const [graceElapsed, setGraceElapsed] = useState(false);
  const alarming = isFreshnessAlarming(freshness);
  useEffect(() => {
    if (!alarming) {
      setGraceElapsed(false);
      return;
    }
    const id = setTimeout(() => setGraceElapsed(true), 4000);
    return () => clearTimeout(id);
  }, [alarming]);

  // A step stays on the screen through a read that fails in passing (`useShownStep`).
  if (loadError && step === null) {
    return (
      <div
        className={`flex min-h-screen items-center justify-center bg-gray-950 p-8 text-white ${className ?? ''}`}
      >
        <div className="text-center">
          <p className="text-3xl font-bold">
            {t('scoring.scoreboard.loadError', { status: String(loadError.status) })}
          </p>
          {loadError.message && <p className="mt-3 text-xl text-gray-400">{loadError.message}</p>}
        </div>
      </div>
    );
  }

  if (!match) {
    return (
      <div
        className={`flex min-h-screen items-center justify-center bg-gray-950 p-8 text-white ${className ?? ''}`}
      >
        <div className="flex items-center gap-4 text-2xl text-gray-400">
          <span className="h-8 w-8 animate-spin rounded-full border-2 border-gray-400 border-t-transparent" />
          <span>{t('scoring.scoreboard.loading')}</span>
        </div>
      </div>
    );
  }

  const redName = match.redFighterName ?? t('scoring.lice.red');
  const blueName = match.blueFighterName ?? t('scoring.lice.blue');
  const redStyle = sideStyle(match.scoringConfig, 'red');
  const blueStyle = sideStyle(match.scoringConfig, 'blue');
  // The raw stored config: a Tournament saved before the limit existed has none.
  const protestLimit = protestRulesOf(match.scoringConfig?.display).limit;

  // Connection cue — one shared chip now, driven by the shared freshness state
  // rather than by two hand-rolled pills with hard-coded amber/green.
  //
  // Two suppressions survive the move, both about not alarming a projector
  // nobody is standing next to:
  //   - a FINISHED match is static, so there is nothing to be stale about;
  //   - the 4s debounce below covers the normal initial handshake, which lands
  //     after the first HTTP fetch and would otherwise flash on every load.
  // A working poll is no longer suppressed by special-casing `pollMs` at the
  // call site: `deriveFreshness` reports it as `polling`, and the chip renders
  // that as information rather than as an alarm.
  const isFinalMatch = match.status === 'completed' || match.status === 'voided';
  const isLiveBout = match.status === 'running' || match.status === 'paused';
  const showCue = !isFinalMatch && (alarming ? graceElapsed : isLiveBout);
  // Past the error screen with an error: a step holds, and the hall sees that nothing comes in.
  const cue: Freshness | null = loadError ? { kind: 'stale' } : showCue ? freshness : null;
  const connectionCue = cue && <FreshnessChip freshness={cue} t={t} />;
  // Nobody is on the piste once the bout is completed or voided, as the public page says: the
  // end card of the day's last bout names no one (closing D Minor 1).
  const redOnPiste = isFinalMatch ? null : match.redOnPiste;
  const blueOnPiste = isFinalMatch ? null : match.blueOnPiste;
  // A running duel bout shows its running duel's points, a finished one its duels won (call 44).
  const scores = tvBoardOf(match);
  const scoreIdentity = scoreIdentityOf(match.id, scores);
  // The team lines read what the board read; each draws nothing on an individual bout.
  const board: TeamShowBoard = {
    match,
    exchanges,
    penalties,
    corrections,
    clockEvents: clock?.events,
    clockStatus,
    elapsedMs,
    mirror,
    names: { red: redName, blue: blueName },
    apiBaseUrl,
    t,
  };
  const corner = (color: 'red' | 'blue') =>
    TeamLines && <TeamLines slot="corner" color={color} board={board} />;

  const redColumn = (
    <FighterColumn
      key="red"
      name={redName}
      colour={match.redColour}
      photoUrl={match.redFighterPhotoUrl ?? null}
      logoUrl={match.redLogoUrl}
      club={match.redClub ?? null}
      score={scores.red}
      scoreIdentity={scoreIdentity}
      sideId={match.redSideId}
      onPiste={redOnPiste}
      teamLines={corner('red')}
      penalties={penalties}
      protests={protests}
      protestLimit={protestLimit}
      t={t}
      tintHex={redStyle.border}
    />
  );
  const blueColumn = (
    <FighterColumn
      key="blue"
      name={blueName}
      colour={match.blueColour}
      photoUrl={match.blueFighterPhotoUrl ?? null}
      logoUrl={match.blueLogoUrl}
      club={match.blueClub ?? null}
      score={scores.blue}
      scoreIdentity={scoreIdentity}
      sideId={match.blueSideId}
      onPiste={blueOnPiste}
      teamLines={corner('blue')}
      penalties={penalties}
      protests={protests}
      protestLimit={protestLimit}
      t={t}
      tintHex={blueStyle.border}
    />
  );
  // Mirror swaps the whole fighter panel (score + name + club + cards)
  // left↔right so the display reads right on a TV facing the audience.
  const [leftColumn, rightColumn] = mirror ? [blueColumn, redColumn] : [redColumn, blueColumn];

  // Mounted with no step too: it reads ahead what it will say of the two sides.
  const presentation = Presentation && match.presentable && (
    <Presentation
      match={match}
      step={step}
      live={shown.live}
      mirror={mirror}
      names={{ red: redName, blue: blueName }}
      connectionCue={connectionCue}
      apiBaseUrl={apiBaseUrl}
      t={t}
    />
  );
  const scoreboard = step === null && (
    <div className={`flex min-h-screen flex-col bg-gray-950 text-white ${className ?? ''}`}>
      <TVHeader
        match={match}
        redName={redName}
        blueName={blueName}
        redBorder={redStyle.border}
        blueBorder={blueStyle.border}
        exchanges={exchanges}
        mirror={mirror}
        connectionCue={connectionCue}
        t={t}
      />

      {/* The 380px centre floor yields below ~1267px (where 30vw drops under it).
          Without that `min()` a windowed display starves the fighter columns —
          they'd hold ~262px at 1000px wide while the numeral still demanded its
          full width, so the scores painted over the clock. Fluid type alone does
          not fix it: the floor has to move too. */}
      <div className="grid flex-1 grid-cols-[1fr_minmax(min(380px,30vw),28%)_1fr] gap-6 px-6 py-4">
        {leftColumn}
        <CenterColumn
          match={match}
          clockStatus={clockStatus}
          elapsedMs={elapsedMs}
          penalties={penalties}
          corrections={corrections}
          protests={protests}
          exchanges={exchanges}
          countdownRemaining={countdownRemaining}
          clockEvents={clock?.events}
          redName={redName}
          blueName={blueName}
          teamLines={TeamLines && <TeamLines slot="centre" board={board} />}
          verdictLines={TeamLines && <TeamLines slot="verdict" board={board} />}
          shortHistory={isTeamBout(match)}
          t={t}
        />
        {rightColumn}
      </div>

      <TVFooter match={match} t={t} />
    </div>
  );
  return (
    <>
      {presentation}
      {scoreboard}
    </>
  );
}

// ── Header ────────────────────────────────────────────────────────

export function TVHeader({
  match,
  redName,
  blueName,
  redBorder,
  blueBorder,
  exchanges,
  mirror = false,
  connectionCue,
  t,
}: {
  match: DisplayMatch;
  redName: string;
  blueName: string;
  redBorder: string;
  blueBorder: string;
  exchanges: ExchangeRow[];
  mirror?: boolean;
  connectionCue?: React.ReactNode;
  t: (key: string, values?: Record<string, string | number>) => string;
}) {
  const matchCode = match.roundCode ?? match.matchNumberLabel ?? '';
  const eventName = match.event?.name ?? null;
  const liceName = match.lice?.name ?? null;
  const next = match.nextMatch ?? null;
  // Tournament · Phase · Lice — mirrors the scoring pad header (MatchHeader)
  // so the operator and the TV read the same context. Bracket and Swiss
  // matches have no pool, so the round takes that slot — spelled out, because
  // this line is read by an audience across a hall, not by an operator who
  // knows the codes. The abbreviation stays in the match-code pill above.
  // Truthiness, not `??`: an empty poolName is not nullish and would silently
  // win over the round, leaving the phase slot blank (the pad's endpoint does
  // return '' for a non-pool match — see MatchHeader).
  const phaseLabel = match.poolName?.trim() ? match.poolName : roundLabel(match.roundToken, t);
  const contextLine = [match.tournament?.name ?? null, phaseLabel, liceName]
    .filter((p): p is string => !!p && p.trim().length > 0)
    .join(' · ');
  // The header strip + NEXT tile are light surfaces — clamp the side
  // colours so a white-configured side stays legible (no white-on-white).
  const redOnLight = legibleOn(redBorder, 'light');
  const blueOnLight = legibleOn(blueBorder, 'light');
  // Mirror swaps the "X vs Y" name order to match the swapped body columns. A team side carries
  // its colour chip beside its name (call 6).
  const red = { name: redName, color: redOnLight, colour: match.redColour };
  const blue = { name: blueName, color: blueOnLight, colour: match.blueColour };
  const [left, right] = mirror ? [blue, red] : [red, blue];
  // A series of duels says "Duel 2 of 3" while it runs (call 44); a best-of, "Round 2/3".
  const plan = tvPlanOf(match);
  const duelPill = plan.duels ? tvBoardOf(match).pill : null;

  return (
    <header className="border-b border-slate-700 bg-white px-6 py-4 text-slate-900">
      {/* The side tracks may shrink to nothing: a long name in the next-up tile,
          and a long Event name beside two long fighters, are cut on their one
          line. Left to wrap, they made the header taller and pushed the card
          counts off the bottom of the screen. */}
      <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-6">
        <div className="text-stage-row flex min-w-0 flex-col items-start gap-1 text-left font-semibold text-slate-600">
          {eventName && <p className="max-w-full truncate">◇ {eventName}</p>}
          {liceName && <p className="max-w-full truncate text-slate-500">{liceName}</p>}
          {connectionCue}
        </div>
        <div className="flex flex-col items-center gap-1">
          {matchCode && (
            <span className="rounded-full border-2 border-amber-300 bg-amber-50 px-4 py-1 font-mono text-xl font-bold tracking-widest text-amber-700">
              {matchCode}
            </span>
          )}
          {duelPill && (
            <DuelPill
              pill={duelPill}
              t={t}
              className={PILL}
              redColor={redOnLight}
              blueColor={blueOnLight}
              paused={match.awaitingRoundAdvance}
              mirror={mirror}
              // Muted, as the best-of counter's dash beside it (closing review 6b, 3 M4).
              dashClassName="text-muted"
            />
          )}
          {!plan.duels && runsRounds(plan) && (
            <span className={PILL}>
              {t('scoring.rounds.counter', {
                current: String(match.currentRound ?? 1),
                total: String(match.bestOf),
              })}
              {' · '}
              <span style={{ color: redOnLight }}>{match.redRoundWins ?? 0}</span>
              <span className="mx-0.5 text-slate-400">–</span>
              <span style={{ color: blueOnLight }}>{match.blueRoundWins ?? 0}</span>
              {match.awaitingRoundAdvance ? ' · ⏸' : ''}
            </span>
          )}
          {match.matchFormat?.scoringUnit === 'venues' && (
            <span className={PILL}>
              {t('scoring.rounds.venuesCounter', {
                won: String(venuesWonInRound(exchanges, match.currentRound ?? 1)),
                total: String(
                  getEffectiveVenuesPerRound(
                    {
                      phaseType: match.phaseType ?? undefined,
                      matchNumberLabel: match.matchNumberLabel,
                    },
                    match.matchFormat,
                  ),
                ),
              })}
            </span>
          )}
          {contextLine && (
            <p className="text-stage-row font-semibold text-slate-500">{contextLine}</p>
          )}
          <p className="text-stage-club font-bold">
            <SideName name={left.name} colour={left.colour} color={left.color} />{' '}
            <span className="text-slate-500">{t('scoring.liveMatch.versus')}</span>{' '}
            <SideName name={right.name} colour={right.colour} color={right.color} />
          </p>
        </div>
        <div className="flex min-w-0 justify-end">
          {next && (
            <div className="min-w-0 rounded-lg border border-slate-300 bg-slate-50 px-4 py-2 text-right">
              <p className="text-stage-label font-bold uppercase tracking-widest text-slate-500">
                {t('scoring.liveMatch.upNext')} ▸
              </p>
              <p className="text-stage-subtitle truncate font-semibold">
                <span style={{ color: redOnLight }}>●</span>{' '}
                <SideName name={next.redFighterName ?? '—'} colour={next.redColour} />
              </p>
              <p className="text-stage-subtitle truncate font-semibold">
                <span style={{ color: blueOnLight }}>●</span>{' '}
                <SideName name={next.blueFighterName ?? '—'} colour={next.blueColour} />
              </p>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}

/**
 * A side's name, with its team's colour chip before it (call 6). A Fighter's side has no colour
 * and shows the name alone. `color` tints the name where the line takes the side colour.
 *
 * The chip (`TeamChip`) takes the scope's ink for its edge: on the stage the line sets
 * `data-theme="dark"`, or a black team's chip would vanish into the near-black.
 */
function SideName({
  name,
  colour,
  color,
}: {
  name: string;
  colour: string | null;
  color?: string;
}) {
  return (
    <span style={color ? { color } : undefined}>
      <TeamChip colour={colour} />
      {name}
    </span>
  );
}

/** The verdict's winner: the trophy, then the side's name with its chip, on the stage. */
function WinnerLine({ winner }: { winner: { name: string; colour: string | null } }) {
  return (
    <p data-theme="dark" className="text-stage-name font-bold">
      🏆 <SideName name={winner.name} colour={winner.colour} />
    </p>
  );
}

// ── Fighter columns ───────────────────────────────────────────────

function FighterColumn({
  name,
  colour,
  photoUrl,
  logoUrl,
  club,
  score,
  scoreIdentity,
  sideId,
  onPiste,
  teamLines,
  penalties,
  protests,
  protestLimit,
  t,
  tintHex,
}: {
  name: string;
  /** A team side's colour, for its chip; null on a Fighter's side. */
  colour: string | null;
  photoUrl: string | null;
  /** A team side's logo, shown where a Fighter's photo is (call 6). */
  logoUrl: string | null;
  club: { name: string; logoUrl: string | null } | null;
  score: number;
  /** What the score counts, for its tick (`ScoreNumeral`). */
  scoreIdentity: string;
  /** The side key: a Fighter's Registration id or a team's id; null while not known. */
  sideId: string | null;
  /** Who is on the piste for a team (slice 2b, call 9); null shows no line. */
  onPiste: OnPiste | null;
  /** The team lines under it ("next", survivor's "1 of 3 out"); drawn with the on-piste line. */
  teamLines: React.ReactNode;
  penalties: Penalty[];
  protests: MatchProtest[];
  protestLimit: number | null;
  t: Translator;
  tintHex: string;
}) {
  // By side key: a team card names its team and no Registration. A side not known yet is nobody,
  // so a card is never shown under a side with no key (`null === null` put it under both).
  const myPenalties = penalties.filter((p) => !p.voided && isRowOfSide(p, sideId));
  const tint = legibleOn(tintHex, 'dark');
  // A grid item in a `1fr` track: its one-line names below would set the track's minimum and
  // widen the column, never cut (review B5, I1). `min-w-0` lets them cut; only with the on-piste
  // group, the one holder of a line that does not wrap, so an individual bout's markup is the same.
  return (
    <div
      className={`flex flex-col items-center justify-start gap-6 pt-6${onPiste ? ' min-w-0' : ''}`}
    >
      <p className="text-stage-score font-black leading-none tabular-nums" style={{ color: tint }}>
        {/* Armed at once: the column is drawn with the bout's first read. */}
        <ScoreNumeral value={score} identity={scoreIdentity} armed />
      </p>
      {/* Fighter photo (or team logo) above the name; side-tinted initials
          when there's neither, so red vs blue stay distinguishable on the projector. */}
      <FighterAvatar name={name} photoUrl={photoUrl} logoUrl={logoUrl} tint={tint} />
      <p data-theme="dark" className="text-stage-name text-center font-bold leading-tight">
        <SideName name={name} colour={colour} />
      </p>
      {/* One line each, cut with "…" (ruling 1304): a long name wrapped and pushed the corner
          off a 1080p screen. */}
      {onPiste && (
        <div className="flex min-w-0 max-w-full flex-col items-center gap-1">
          <p
            data-testid="tv-on-piste"
            className="text-stage-subtitle max-w-full truncate text-center text-stage-foreground"
          >
            {t('scoring.onPiste.line', { who: onPisteLabel(onPiste, t) })}
          </p>
          {teamLines}
        </div>
      )}
      {club && (
        <div className="text-stage-club flex items-center justify-center gap-3 text-gray-300">
          {club.logoUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={club.logoUrl}
              alt=""
              width={80}
              height={80}
              className={`${STAGE_CLUB_LOGO} rounded-full border border-white/20 bg-white/5 object-contain`}
            />
          )}
          <span>{club.name}</span>
        </div>
      )}
      {/* The corner's last line: spec 61 measures its bottom on a 1080p screen (ruling 1304).
          Named only with the on-piste group, as `min-w-0` above; not `tv-`, the team lines'
          prefix that spec 56's axe check reads. */}
      <div
        data-testid={onPiste ? 'corner-cards' : undefined}
        className="flex flex-wrap items-center justify-center gap-3 pt-2"
      >
        {CARD_COLORS.map((card) => {
          const count = myPenalties.filter((p) => p.card === card).length;
          return (
            <span
              key={card}
              className={`text-stage-club inline-flex items-center gap-2 rounded-full px-4 py-1.5 font-bold transition-opacity ${CARD_CHIP_BG[card]} ${
                count === 0 ? 'opacity-30' : ''
              }`}
            >
              <span className="inline-block h-3 w-3 rounded-sm bg-white/70" />
              {count}
            </span>
          );
        })}
        {sideId && (
          <TvProtestChip
            protests={protests}
            sideId={sideId}
            limit={protestLimit}
            fighterName={name}
            t={t}
          />
        )}
      </div>
    </div>
  );
}

// Fighter photo for the scoreboard column. A team's logo takes the photo's
// place, whole (contained, not cropped). It is decorative (`alt=""`), as the
// photo is: the team's name is the line right under it, and a screen reader
// would read it twice (WAI H2). Falls back to side-tinted initials (not the
// red-only packages/ui Avatar, which would mislabel the blue fighter) so both
// sides stay legible on a projector: a team with no logo shows what a Fighter
// with no photo shows.
function FighterAvatar({
  name,
  photoUrl,
  logoUrl,
  tint,
}: {
  name: string;
  photoUrl: string | null;
  logoUrl: string | null;
  tint: string;
}) {
  if (logoUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={logoUrl}
        alt=""
        width={128}
        height={128}
        className={`${STAGE_AVATAR} rounded-full border-4 bg-stage-foreground/5 object-contain`}
        style={{ borderColor: tint }}
      />
    );
  }
  if (photoUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={photoUrl}
        alt=""
        width={128}
        height={128}
        className={`${STAGE_AVATAR} rounded-full border-4 object-cover`}
        style={{ borderColor: tint }}
      />
    );
  }
  return (
    <div
      className={`${STAGE_AVATAR} text-stage-name flex items-center justify-center rounded-full border-4 bg-white/5 font-black`}
      style={{ borderColor: tint, color: tint }}
    >
      {initials(name)}
    </div>
  );
}

function initials(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');
}

// ── Centre column ─────────────────────────────────────────────────

function CenterColumn({
  match,
  clockStatus,
  elapsedMs,
  penalties,
  corrections,
  protests,
  exchanges,
  countdownRemaining,
  clockEvents,
  redName,
  blueName,
  teamLines,
  verdictLines,
  shortHistory,
  t,
}: {
  match: DisplayMatch;
  clockStatus: 'idle' | 'running' | 'halted' | 'ended';
  elapsedMs: number;
  penalties: Penalty[];
  corrections: MatchScoreCorrection[];
  protests: MatchProtest[];
  exchanges: ExchangeRow[];
  countdownRemaining: number | null;
  clockEvents: ClockEvent[] | undefined;
  redName: string;
  blueName: string;
  /** The team lines under the clock (the leg, the swap countdown). */
  teamLines: React.ReactNode;
  /** The team lines under the verdict, whichever it is (the top scorer). */
  verdictLines: React.ReactNode;
  /** A team bout: the Match history is shorter, so the board fits the screen (ruling 1304). */
  shortHistory: boolean;
  t: (k: string, p?: Record<string, string>) => string;
}) {
  const isEnded = clockStatus === 'ended';
  // timerMode decides which way this numeral runs; the phase decides what it
  // counts against. The projector ignored both until now — it rendered raw
  // elapsed time, so a countdown tournament (the default) counted up all day.
  const matchFormat = match.matchFormat ?? DEFAULT_MATCH_FORMAT_CONFIG;
  const clockArgs = [matchFormat, match.phaseType ?? undefined, match.matchNumberLabel] as const;
  const shownClockMs = displayClockMs(elapsedMs, ...clockArgs);
  const warnClock = shouldWarnClock(elapsedMs, ...clockArgs);
  // Double cap reached: both fighters lose, 0-0 with no recorded winner.
  // end_reason disambiguates this from a genuine tie.
  const isDoubleLoss = isEnded && match.endReason === 'max_doubles';
  // A black card closed the match: the carded fighter forfeits, the opponent
  // wins. The recorded winner is what says so — the fixed-loss score happens to
  // agree, but a keep-current injury forfeit does not, and neither does an
  // override that awards the bout to the fighter behind on points.
  const isBlackCard = isEnded && match.endReason === 'black_card';
  const winner = useMemo(() => {
    if (!isEnded) return null;
    // By side key: a team bout's winner is a team, and a forfeit can crown the side behind on
    // points. Never the Registration ids: a team side has none.
    const side = resolveMatchWinner({
      status: 'completed',
      winnerSideId: match.winnerSideId,
      redSideId: match.redSideId,
      blueSideId: match.blueSideId,
    });
    if (side === null) return null;
    return side === 'red'
      ? { side, name: redName, colour: match.redColour }
      : { side, name: blueName, colour: match.blueColour };
  }, [
    isEnded,
    match.winnerSideId,
    match.redSideId,
    match.blueSideId,
    match.redColour,
    match.blueColour,
    redName,
    blueName,
  ]);

  // The same numbered timeline the referee pad and the public match page show —
  // exchanges and cards merged into one contiguous 1..N sequence, newest first,
  // so "#6" means the same event on the projector and on the pad.
  const events = useMemo(
    () =>
      buildUnifiedTimeline({
        exchanges,
        penalties,
        corrections,
        protests,
        redName,
        blueName,
        redSideId: match.redSideId,
        blueSideId: match.blueSideId,
        t,
        config: match.scoringConfig ?? DEFAULT_SCORING_CONFIG,
      }),
    [
      exchanges,
      penalties,
      corrections,
      protests,
      redName,
      blueName,
      match.redSideId,
      match.blueSideId,
      match.scoringConfig,
      t,
    ],
  );

  // Same rows, read as momentum instead of history. A bout of rounds (a best-of,
  // a series of duels) shows the open round only, so while it runs the chart and
  // the big numerals agree. A finished duel bout's numerals are its duels won
  // (call 44); its chart stays the last duel's points.
  const roundsRun = runsRounds(tvPlanOf(match));
  const flow = useMemo(
    () =>
      buildBoutFlow({
        exchanges,
        penalties,
        corrections,
        redSideId: match.redSideId,
        blueSideId: match.blueSideId,
        matchFormat: match.matchFormat ?? DEFAULT_MATCH_FORMAT_CONFIG,
        phaseType: match.phaseType,
        // As the board: the open round is wiped by its own end, which the bout may not name.
        endReason: roundEndReason(match.roundsJson, match.currentRound ?? 1, match.endReason),
        roundsRun,
        currentRound: match.currentRound,
        clockEvents,
      }),
    [
      exchanges,
      penalties,
      corrections,
      match.redSideId,
      match.blueSideId,
      match.matchFormat,
      match.phaseType,
      match.endReason,
      match.roundsJson,
      roundsRun,
      match.currentRound,
      clockEvents,
    ],
  );

  return (
    // min-w-0 as a grid item: without it this column's min-content width wins
    // over the centre track and the timeline rows push into the score numerals.
    // Still needed now that the track floor is fluid — min-content doesn't care
    // what the floor is.
    <div className="flex min-w-0 flex-col items-center gap-4 pt-6">
      <span
        className={`text-stage-label rounded-full px-4 py-1 font-bold uppercase tracking-widest ${
          clockStatus === 'running'
            ? 'bg-green-900 text-green-300'
            : clockStatus === 'halted'
              ? 'bg-yellow-900 text-yellow-300'
              : clockStatus === 'ended'
                ? 'bg-gray-800 text-gray-400'
                : 'bg-gray-800 text-gray-500'
        }`}
      >
        {t(statusLabelKey('clock', clockStatus))}
      </span>

      {isEnded ? (
        <div className="flex flex-col items-center gap-4 py-8 text-center">
          {isDoubleLoss ? (
            <>
              <p className="text-stage-verdict font-black uppercase tracking-widest text-red-500">
                {t('scoring.liveMatch.doubleLoss')}
              </p>
              <p className="text-stage-subtitle font-bold text-red-300">
                {t('scoring.liveMatch.doubleLossSubtitle')}
              </p>
            </>
          ) : isBlackCard ? (
            <>
              <p className="text-stage-verdict font-black uppercase tracking-widest text-red-500">
                {t('scoring.liveMatch.blackCard')}
              </p>
              {winner && <WinnerLine winner={winner} />}
            </>
          ) : (
            <>
              <p className="text-stage-verdict font-black uppercase tracking-widest text-amber-400">
                {t('scoring.scoreboard.matchEnded')}
              </p>
              {winner && <WinnerLine winner={winner} />}
            </>
          )}
          {verdictLines}
          {countdownRemaining !== null && (
            <p className="text-stage-club mt-4 text-gray-400">
              {t('scoring.scoreboard.nextMatchIn', { seconds: String(countdownRemaining) })}
            </p>
          )}
          {countdownRemaining === null && !match.nextMatchId && (
            <p className="text-stage-row mt-4 text-gray-500">
              {t('scoring.scoreboard.lastMatchOnLice')}
            </p>
          )}
        </div>
      ) : (
        <>
          <p
            className={`text-stage-clock font-mono font-black tabular-nums leading-none ${
              clockStatus === 'running'
                ? warnClock
                  ? 'text-red-500'
                  : 'text-white'
                : clockStatus === 'halted'
                  ? 'text-yellow-400'
                  : 'text-gray-600'
            }`}
          >
            {formatClockMs(shownClockMs)}
          </p>
          {match.startedAt && (
            <p className="text-stage-label uppercase tracking-widest text-gray-500">
              {t('scoring.clock.totalTime')}{' '}
              <span className="font-mono">
                {formatClockMs(Date.now() - new Date(match.startedAt).getTime())}
              </span>
            </p>
          )}
          {teamLines}
        </>
      )}

      {/* Bout flow — how the lead moved. No pointer on a projector, so it
          renders inert: no scrub handlers, no highlight. */}
      <div className="mt-4 w-full min-w-0">
        <BoutFlowChart
          series={flow}
          config={match.scoringConfig}
          redName={redName}
          blueName={blueName}
          redColour={match.redColour}
          blueColour={match.blueColour}
          surface="dark"
          scale="tv"
          t={t}
        />
      </div>

      {/* Exchange history — the full timeline, scrollable and pinned to the
          newest row (the projector has no operator to scroll it). */}
      <div className="mt-4 w-full min-w-0">
        <p className="text-stage-meta mb-2 text-center font-bold uppercase tracking-widest text-gray-500">
          {t('scoring.lice.eventsHeader')}
        </p>
        <MatchTimeline
          events={events}
          // The bout that was READ; the first read brings it with its rows, so armed at once.
          identity={match.id}
          armed
          scale="tv"
          tvHeight={shortHistory ? 'short' : 'tall'}
          ariaLabel={t('scoring.lice.eventsHeader')}
          redColour={match.redColour}
          blueColour={match.blueColour}
          t={t}
        />
      </div>
    </div>
  );
}

// ── Footer ────────────────────────────────────────────────────────

function TVFooter({
  match,
  t: _t,
}: {
  match: DisplayMatch;
  t: (k: string, p?: Record<string, string>) => string;
}) {
  const tournamentName = match.tournament?.name ?? null;
  const liceName = match.lice?.name ?? null;
  return (
    <footer className="border-t border-slate-700 bg-white px-6 py-2 text-center text-sm text-slate-600">
      {tournamentName && <span className="font-semibold">{tournamentName}</span>}
      {tournamentName && liceName && <span className="mx-2">·</span>}
      {liceName && <span>{liceName}</span>}
    </footer>
  );
}

// Clock math and formatting live in `@myclash/types` match-clock.ts — the one
// owner shared with the scoring pad, the admin preview and the ruleset engine.
