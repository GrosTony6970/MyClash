'use client';

/**
 * ScoringCenterControls — centre column for the redesigned scoreboard.
 *
 * Renders, top-to-bottom:
 *   1. Status badge (HALTED / RUNNING / ENDED)
 *   2. Big timer numeral
 *   3. TOTAL TIME caption
 *   4. Primary Play/Pause toggle (Start / Pause / Resume / Re-open)
 *   5. Double-count X/Y chip
 *   6. Double button (single, not per-side)
 *   7. No exchange button (single, not per-side)
 *   8. Scrollable unified EVENTS list (exchanges + penalties)
 *   9. Spacebar hint (muted)
 *
 * The undo and what closes the bout stand in the bar at the foot of the screen (`PadBottomBar`).
 */

import { useMemo, useState } from 'react';
import type { MatchFormatConfig, TournamentScoringConfig } from '@myclash/types';
import { useI18n } from '@myclash/next-i18n/client';
import { useScoringTheme } from '../theme/ThemeProvider';
import {
  clockStatusSemantic,
  sideStyle,
  StatusBadge,
  statusLabelKey,
  type UnifiedEvent,
} from '@myclash/ui';
import {
  displayClockMs,
  effectiveTimeLimitSeconds,
  elapsedActiveMs,
  formatClockMs,
  shouldWarnClock,
  suddenDeathElapsedMs,
  type ClockState,
} from './scoreboard-clock';
import type { MatchScoringData } from '../hooks/useMatchScoringData';
import type { UseScoringSubmitResult } from '../hooks/useScoringSubmit';
import { useClockNow } from '../hooks/useClockNow';
import { useTimeUpCue } from '../hooks/useTimeUpCue';
import { useSwapBeep } from '../hooks/useSwapCue';
import type { SwapBout } from '../lib/swap-cue';
import { PAD_KEYS } from '../lib/pad-keys';
import { isDoubleLoss } from './is-double-loss';
import { blackCardLoserName } from './black-card-loss';
import { NoExchangeReasonDialog } from './NoExchangeReasonDialog';
import { CornerDot } from './CornerDot';
import { BoutHistory } from './BoutHistory';

interface ScoringCenterControlsProps {
  /** Match status (DB enum) — drives the DOUBLE LOSS banner once completed. */
  matchStatus: string;
  /** matches.end_reason — drives the BLACK CARD banner when 'black_card'. */
  endReason?: string | null;
  matchFormat: MatchFormatConfig;
  /** Phase + match label resolve the per-phase time limit and the countdown
   *  direction for the big clock. */
  phaseType?: 'pool' | 'single_elim' | 'double_elim' | 'swiss';
  matchNumberLabel?: string | null;
  config: TournamentScoringConfig;
  redName: string;
  blueName: string;
  /** Each side's key, a Fighter's Registration or a team: the history and the banner place by it. */
  redSideId: string | null;
  blueSideId: string | null;
  /** A team side's colour, for its chip on the history rows (call 6); null on a Fighter's side. */
  redColour: string | null;
  blueColour: string | null;
  canScore: boolean;
  /** The bout waits for a Fighter: Start is greyed. `onClockAction` refuses it too, for the keys. */
  startBlocked: boolean;
  /** Current clock state. */
  clockState: ClockState | null;
  /** Loading + error from the clock action POST. */
  clockLoading: boolean;
  clockError: string | null;
  /**
   * This tablet still holds clock presses of the bout. A Reopen needs the
   * server's answer, and the server does not know those presses yet: it
   * waits until the queue has sent them (as the bar's Reset does).
   */
  pressesWaiting: boolean;
  /** The server refused a clock press of this bout: what, why and the way out. */
  heldPressNotice: string | null;
  /**
   * Trigger a clock state machine transition. Handled by the parent
   * (MatchView) because the action + match-refresh wiring lives there.
   */
  onClockAction: (action: 'start' | 'halt' | 'resume' | 'end' | 'reopen' | 'reset_clock') => void;
  /** Shared scoring submit pipeline — Double + No exchange consume this. */
  submit: UseScoringSubmitResult;
  /** The match's events, read once by `MatchView`. */
  scoring: MatchScoringData;
  /** The bout's list (`useBoutEvents`), newest first. */
  events: UnifiedEvent[];
  /** Locked match → read-only: hide clock/scoring controls, keep timer + timeline. */
  readOnly?: boolean;
  // ── Best-of-N rounds ──
  /** True when bestOf > 1: the round pips show. */
  isBestOf?: boolean;
  currentRound?: number;
  redRoundWins?: number;
  blueRoundWins?: number;
  /** The doubles of the open round, and the limit the server applies (null: none). */
  doubles: number;
  doublesLimit: number | null;
  // ── Level at time ──
  /** Sudden death is live: the clock wears a skull and counts up. */
  inSuddenDeath?: boolean;
  /** What the swap cue reads of the bout (`useSwapCue`): the beep is rung here, where time ticks. */
  swapBout: SwapBout | null;
}

/**
 * Renders MM:SS at full size with the centiseconds (:CS) at half size, never under 12px. They were
 * also faded to 60%, and half of the 12px "total time" line is 6px (D40).
 */
function ClockText({ ms }: { ms: number }) {
  const s = formatClockMs(ms);
  const i = s.lastIndexOf(':');
  if (i <= 0) return <>{s}</>;
  return (
    <>
      {s.slice(0, i)}
      <span className="text-[max(0.5em,12px)] font-bold">{s.slice(i)}</span>
    </>
  );
}

export function ScoringCenterControls({
  matchStatus,
  endReason,
  matchFormat,
  phaseType,
  matchNumberLabel,
  config,
  redName,
  blueName,
  redSideId,
  blueSideId,
  redColour,
  blueColour,
  canScore,
  startBlocked,
  clockState,
  clockLoading,
  clockError,
  pressesWaiting,
  heldPressNotice,
  onClockAction,
  submit,
  scoring,
  events,
  readOnly,
  isBestOf = false,
  currentRound = 1,
  redRoundWins = 0,
  blueRoundWins = 0,
  doubles: doubleCount,
  doublesLimit: maxDoubles,
  inSuddenDeath = false,
  swapBout,
}: ScoringCenterControlsProps) {
  const { t } = useI18n();
  // This column IS the pad, so it takes the pad scope. Needed in JS because
  // StatusBadge picks raw palette classes by its `surface` argument — they
  // cannot follow the CSS scope the way a semantic token class does.
  const { padScope } = useScoringTheme();
  const status = clockState?.status ?? 'idle';
  const [noExchangeOpen, setNoExchangeOpen] = useState(false);
  const { activePenalties } = scoring;

  // Live ticker — runs while running AND while halted so the wall-clock
  // TOTAL TIME keeps flowing through pauses (the big clock is unaffected:
  // elapsedActiveMs is constant when not running). Frozen when idle/ended.
  const now = useClockNow(status);

  // Raw accumulated active ms; the big clock counts DOWN from the phase limit
  // in countdown mode and UP otherwise (scoreboard-clock is the single source).
  const elapsedMs = useMemo(() => elapsedActiveMs(clockState, now), [clockState, now]);
  const shownMs = displayClockMs(elapsedMs, matchFormat, phaseType, matchNumberLabel);
  const warned = shouldWarnClock(elapsedMs, matchFormat, phaseType, matchNumberLabel);
  // How long sudden death has been running — the count-up UNDER the skull. A
  // countdown pinned at 00:00 says nothing about how long the deciding exchange
  // has taken, which is the one number that matters once the chain is spent.
  const limitSeconds = effectiveTimeLimitSeconds(matchFormat, phaseType, matchNumberLabel);
  const suddenDeathMs = suddenDeathElapsedMs(
    elapsedMs,
    matchFormat.timerMode === 'countdown' && limitSeconds !== null ? limitSeconds * 1000 : null,
  );
  // The beep of "time is up", from the one live time of the screen. At the
  // limit whatever the clock counts: the bout ends there in both modes.
  useTimeUpCue(status, elapsedMs, limitSeconds === null ? null : limitSeconds * 1000);
  useSwapBeep(swapBout, clockState, elapsedMs);
  // eslint-disable-next-line react-hooks/preserve-manual-memoization -- intentional manual memo the React Compiler cannot preserve.
  const totalMs = useMemo(() => {
    if (!clockState?.startedAt) return 0;
    return now - new Date(clockState.startedAt).getTime();
  }, [clockState?.startedAt, now]);

  // Queued doubles count. Max-doubles is a rule the referee acts on — a bout
  // ends on it — so a chip that stops moving offline is worse than no chip.
  // Of the open round, under the limit the server applies: the bout screen
  // gives both, from its one view of the rounds (`padSeries`). The DOUBLE LOSS
  // banner does not read this count: it reads how the bout ended.
  const doubleLoss = isDoubleLoss(matchStatus, endReason);

  // Black card closed the match (per the penalty ruleset). Name the carded
  // side, a Fighter or a team, so the banner reads "Black card — {side}".
  const blackCardLoser = blackCardLoserName({
    endReason,
    penalties: activePenalties,
    redSideId,
    blueSideId,
    redName,
    blueName,
  });
  const doubleChipTone = (() => {
    if (maxDoubles === null) return 'bg-surface text-foreground-secondary';
    if (doubleCount >= maxDoubles) return 'bg-danger/15 text-danger border border-danger';
    if (doubleCount >= maxDoubles - 1) return 'bg-warning/15 text-warning border border-warning';
    return 'bg-surface text-foreground-secondary';
  })();

  const primary = primaryAction(status);

  return (
    // First under 860px, where it spans red and blue; between them from there on.
    <div className="order-first col-span-2 flex min-w-0 flex-col items-center gap-2 px-2 min-[860px]:order-none min-[860px]:col-span-1">
      {/* Double-loss banner — the double cap was hit, both fighters lose
          and the match is closed (scoring is already locked by status). */}
      {doubleLoss && (
        <div className="w-full rounded-xl border-2 border-danger bg-danger/15 px-4 py-3 text-center">
          <p className="text-lg font-black uppercase tracking-widest text-danger">
            {t('scoring.liveMatch.doubleLoss')}
          </p>
          <p className="mt-1 text-xs font-semibold text-danger">
            {t('scoring.liveMatch.doubleLossSubtitle')}
          </p>
        </div>
      )}

      {/* Black-card banner — a black card closed the match per the penalty
          ruleset; the carded fighter forfeits, the opponent wins. Page-black
          edged in ink, so it literally reads as a black card against the
          lighter surface it sits on. */}
      {blackCardLoser && (
        <div className="w-full rounded-xl border-2 border-foreground bg-background px-4 py-3 text-center">
          <p className="text-lg font-black uppercase tracking-widest text-foreground">
            {t('scoring.liveMatch.blackCard')}
          </p>
          <p className="mt-1 text-xs font-semibold text-foreground-secondary">{blackCardLoser}</p>
        </div>
      )}

      {/* Status badge: the shared one, whose live state pulses a dot and not the words (D35).
          A hand-rolled copy here pulsed the whole chip, to 2.06:1 at the faint end (D40). */}
      <StatusBadge
        data-testid="clock-status"
        data-status={status}
        semantic={clockStatusSemantic(status)}
        surface={padScope}
        size="lg"
        pulsesInLessMotion
      >
        {t(statusLabelKey('clock', status))}
      </StatusBadge>

      {/* SUDDEN DEATH replaces the numeral with a skull and a count-up. A
          countdown pinned at 00:00 tells the referee nothing, and the one
          number that matters is how long the deciding exchange has taken.
          It ends when a fighter LEADS — never "the next point", because one
          afterblow can score both of them and leave the bout as level as it
          was. Scoring keeps the pad's normal gate throughout. */}
      {inSuddenDeath ? (
        <div className="flex flex-col items-center gap-1" data-testid="sudden-death">
          <span
            className="text-6xl leading-none"
            role="img"
            aria-label={t('scoring.level.suddenDeathBanner')}
          >
            💀
          </span>
          <span className="text-xs font-bold uppercase tracking-widest text-danger">
            {t('scoring.level.suddenDeathBanner')}
          </span>
          <span className="font-mono text-2xl font-black tabular-nums leading-none text-foreground">
            <ClockText ms={suddenDeathMs} />
          </span>
          <span className="text-xs text-muted">{t('scoring.level.suddenDeathHint')}</span>
        </div>
      ) : (
        /* Timer — countdown-aware; turns red in the final 10s of a countdown. */
        <p
          data-testid="clock-time"
          className={`font-mono text-6xl font-black leading-none tabular-nums pad-lg:text-8xl pad-xl:text-9xl ${
            warned
              ? 'text-danger'
              : status === 'running'
                ? 'text-foreground'
                : status === 'halted'
                  ? 'text-warning'
                  : 'text-muted'
          }`}
        >
          <ClockText ms={shownMs} />
        </p>
      )}

      {/* Total time */}
      {clockState?.startedAt && (
        <p className="text-xs uppercase tracking-widest text-muted pad-lg:text-base">
          {t('scoring.clock.totalTime')}{' '}
          <span className="font-mono">
            <ClockText ms={totalMs} />
          </span>
        </p>
      )}

      {clockError && <p className="text-center text-sm text-danger">{clockError}</p>}

      {heldPressNotice && (
        <p
          role="alert"
          data-testid="clock-press-held"
          className="w-full rounded-lg bg-danger/15 px-3 py-2 text-center text-sm font-semibold text-danger"
        >
          {heldPressNotice}
        </p>
      )}

      {/* The tablet could not write the last press down: it is not counted. */}
      {submit.notSaved && (
        <p
          role="alert"
          data-testid="hit-not-saved"
          className="w-full rounded-lg bg-danger/15 px-3 py-2 text-center text-sm font-semibold text-danger"
        >
          {t('scoring.lice.hitNotSaved')}
        </p>
      )}

      {!readOnly && (
        <>
          {/* Primary Play/Pause toggle */}
          {primary && (
            <button
              type="button"
              data-testid="clock-primary-button"
              // The single button that is Start / Pause / Resume / Re-open by
              // turn, so `data-action` is the only reliable way to say WHICH
              // transition was just taken.
              data-action={primary.action}
              disabled={
                clockLoading ||
                (primary.action === 'reopen' && pressesWaiting) ||
                (primary.action === 'start' && startBlocked)
              }
              onClick={() => onClockAction(primary.action)}
              className={`min-h-[72px] w-full rounded-2xl border-2 px-6 text-xl font-bold transition-colors disabled:opacity-40 pad-lg:min-h-[96px] pad-lg:text-3xl ${primary.classes}`}
            >
              {primary.icon} {t(primary.labelKey)}
            </button>
          )}

          {/* Best-of round counter + round-win pips (Round N / R wins – B wins) */}
          {isBestOf && (
            <div className="mt-2 flex items-center justify-center gap-2 text-xs font-bold">
              <span className="text-muted">
                {t('scoring.rounds.label', { current: String(currentRound) })}
              </span>
              <span
                data-testid="round-tally"
                data-red={redRoundWins}
                data-blue={blueRoundWins}
                className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-3 py-0.5 tabular-nums text-foreground"
              >
                <CornerDot hex={sideStyle(config, 'red').border} />
                {redRoundWins}
                <span className="text-muted">–</span>
                {blueRoundWins}
                <CornerDot hex={sideStyle(config, 'blue').border} />
              </span>
            </div>
          )}

          {/* Double-count X/Y chip + Double button. The word beside the chip
              says what it counts: a touch screen has no hover (quick win P20).
              In a best-of bout the count and the limit are of the open round. */}
          {/* They share the height left, as the hits beside them do; on a PC screen the history
              under them takes it. */}
          <div className="flex w-full flex-1 flex-col items-center gap-2 pad-lg:flex-none">
            <div className="flex items-center justify-center gap-2 text-xs font-bold pad-lg:text-lg">
              <span data-testid="double-count-caption" className="text-muted">
                {isBestOf
                  ? t('scoring.lice.doublesCaptionRound')
                  : t('scoring.lice.doublesCaption')}
              </span>
              <span
                data-testid="double-count"
                data-count={doubleCount}
                title={
                  isBestOf
                    ? t('scoring.lice.doubleLimitTooltipRound')
                    : t('scoring.lice.doubleLimitTooltip')
                }
                className={`rounded-full px-3 py-0.5 tabular-nums ${doubleChipTone}`}
              >
                {doubleCount}/{maxDoubles ?? '∞'}
              </span>
            </div>
            <button
              type="button"
              data-testid="double-button"
              disabled={!canScore || submit.submitting}
              onClick={() => submit.submitDouble()}
              data-pad-key={PAD_KEYS.double}
              className="max-h-[160px] min-h-[56px] w-full flex-1 rounded-xl border-2 border-warning bg-warning/15 px-4 py-2 text-base font-bold pad-lg:min-h-[72px] pad-lg:text-2xl text-warning hover:bg-warning/25 active:bg-warning/35 disabled:opacity-40"
            >
              ⚔ {t('scoring.lice.eventRowDouble')}
            </button>
            {/* Opens the reason picker rather than recording straight away —
                the pad used to hard-code 'other' on every no-exchange. */}
            <button
              type="button"
              data-testid="no-exchange-button"
              disabled={!canScore || submit.submitting}
              onClick={() => setNoExchangeOpen(true)}
              className="max-h-[160px] min-h-[56px] w-full flex-1 rounded-xl border-2 border-border bg-surface px-4 py-2 text-base font-bold pad-lg:min-h-[72px] pad-lg:text-2xl text-foreground-secondary hover:bg-border active:bg-muted/40 disabled:opacity-40"
            >
              ⏸ {t('scoring.lice.eventRowNoExchange')}
            </button>
          </div>

          <NoExchangeReasonDialog
            open={noExchangeOpen}
            onClose={() => setNoExchangeOpen(false)}
            onChoose={(reason) => submit.submitNoExchange(reason)}
            busy={submit.submitting}
          />
        </>
      )}

      {/* The history, where the screen has room for it with no tap: a PC screen. A tablet and a
          laptop open it from the bar's last entry. It takes the height that is left. */}
      <div className="hidden min-h-[140px] w-full flex-1 flex-col pad-lg:flex">
        <p className="mb-1.5 text-center text-sm font-bold uppercase tracking-wide text-muted">
          {t('scoring.lice.eventsHeader')}
        </p>
        <div className="relative flex-1">
          <div className="absolute inset-0">
            <BoutHistory
              events={events}
              redColour={redColour}
              blueColour={blueColour}
              className="max-h-full! pad-lg:[&_li]:text-base pad-xl:[&_li]:text-xl"
            />
          </div>
        </div>
      </div>

      {/* The keys of the bout screen: Space, D, U (when idle) */}
      {!readOnly && status === 'idle' && (
        <p data-testid="keys-hint" className="mt-2 text-center text-xs text-muted">
          {t('scoring.lice.keysHint')}
        </p>
      )}
    </div>
  );
}

// ── Primary action mapping ────────────────────────────────────────

function primaryAction(status: 'idle' | 'running' | 'halted' | 'ended'): {
  action: 'start' | 'halt' | 'resume' | 'end' | 'reopen' | 'reset_clock';
  labelKey: string;
  icon: string;
  classes: string;
} | null {
  switch (status) {
    case 'idle':
      return {
        action: 'start',
        labelKey: 'scoring.clock.start',
        icon: '▶',
        classes:
          'border-success bg-success text-success-foreground hover:bg-success-hover active:bg-success-hover',
      };
    case 'running':
      return {
        action: 'halt',
        labelKey: 'scoring.clock.pauseShort',
        icon: '⏸',
        classes:
          'border-warning bg-warning text-warning-foreground hover:bg-warning-hover active:bg-warning-hover',
      };
    case 'halted':
      return {
        action: 'resume',
        labelKey: 'scoring.clock.resume',
        icon: '▶',
        classes:
          'border-success bg-success text-success-foreground hover:bg-success-hover active:bg-success-hover',
      };
    case 'ended':
      return {
        action: 'reopen',
        labelKey: 'scoring.clock.reopen',
        icon: '↻',
        classes: 'border-border bg-surface text-foreground hover:bg-border active:bg-muted/40',
      };
    default:
      return null;
  }
}
