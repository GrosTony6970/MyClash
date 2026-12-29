'use client';

/**
 * PadBottomBar — the bar at the foot of the bout screen, always in sight:
 *   - left: the bout's last entry, which opens the whole history;
 *   - middle: "Undo last entry", beside the entry it takes back;
 *   - right: what closes the bout or its clock — Reset, the step of a level bout, End.
 *
 * End stood 12px under the clock's Pause: a tap that landed low ended the bout.
 *
 * "Last" is this screen's list, and the undo asks the server first: another
 * tablet's entry can be newer than what is written here. So after an undo the bar names the entry
 * that was really taken back.
 */

import { useState } from 'react';
import type { LevelStep, MatchFormatConfig } from '@myclash/types';
import { useI18n } from '@myclash/next-i18n/client';
import { ConfirmDialog, Modal, type UnifiedEvent } from '@myclash/ui';
import { useClockNow } from '../hooks/useClockNow';
import type { MatchScoringData } from '../hooks/useMatchScoringData';
import type { UndoLast } from '../hooks/useUndoLast';
import { PAD_KEYS } from '../lib/pad-keys';
import { eventLine } from '../lib/undone-line';
import { BoutHistory } from './BoutHistory';
import { HistoryNotLoaded } from './HistoryNotLoaded';
import { elapsedActiveMs, remedyToOffer, type ClockState } from './scoreboard-clock';

type Phase = 'pool' | 'single_elim' | 'double_elim' | 'swiss';

interface PadBottomBarProps {
  /** The bout's list, the server's rows and the tablet's, newest first (`useBoutEvents`). */
  events: UnifiedEvent[];
  scoring: Pick<MatchScoringData, 'historyUnread' | 'readEventsAgain'>;
  /** A team side's colour, for its chip on the history rows (call 6); null on a Fighter's side. */
  redColour: string | null;
  blueColour: string | null;
  /** "Undo last entry" of this bout (`useUndoLast`): the round-break screen offers the same one. */
  undo: UndoLast;
  /** Locked match: the last entry and the history stay, and no button acts. */
  readOnly: boolean;
  clockState: ClockState | null;
  clockLoading: boolean;
  /** This tablet still holds clock presses of the bout: Reset waits until the queue has sent them. */
  pressesWaiting: boolean;
  onClockAction: (action: 'end' | 'reset_clock') => void;
  /** True when the bout runs rounds: the End button closes the open ROUND. */
  isBestOf: boolean;
  /** A series of duels (the plan's `duels`): the End button says "End duel". */
  duels: boolean;
  /**
   * End the current round (best-of): a row of the tablet's queue, so it never
   * waits for a press before it. The leader wins; a level round is refused on
   * the tablet, in the server's words.
   */
  onEndRound: () => void;
  /**
   * A side has reached the point cap, and the bout is not ended yet. With the network the server
   * ends it; with none it waits for this press, and only the gold score said so.
   */
  capReached: boolean;
  matchFormat: MatchFormatConfig;
  phaseType?: Phase;
  matchNumberLabel?: string | null;
  /**
   * The remedy this LEVEL bout is waiting on, or null when there is none to
   * play — a pool bout whose chain is a draw, a bout with a leader, or a bout
   * already in sudden death with nothing left to advance to.
   */
  levelPending: LevelStep | null;
  /** Take the bout one step down its chain: a row of the tablet's queue. */
  onAdvanceLevelResolution: () => void;
}

const SMALL =
  'min-h-[44px] rounded-lg border-2 px-4 py-1.5 text-sm font-bold disabled:opacity-40 touch-manipulation pad-lg:min-h-[56px] pad-lg:text-lg';

export function PadBottomBar(props: PadBottomBarProps) {
  const { events, scoring, undo, readOnly } = props;
  const { t } = useI18n();
  return (
    // Sticky: a bout too tall for the screen scrolls under it, and the undo stays in reach.
    <div
      data-testid="pad-bottom-bar"
      className="sticky bottom-0 z-sticky border-t border-border bg-background px-3 py-2"
    >
      {!readOnly && <UndoMessages undo={undo} />}
      <div className="mx-auto flex max-w-(--pad-width) flex-wrap items-center gap-2">
        {scoring.historyUnread ? (
          <div className="min-w-0 flex-1">
            {/* What the tablet still holds stays reachable beside it. */}
            <HistoryNotLoaded scoring={scoring} compact />
          </div>
        ) : null}
        <LastEntry {...props} />
        {!readOnly && <TookBack undo={undo} />}
        {!readOnly && (
          <button
            type="button"
            // The bout's list: hits and cards, the server's and the ones that
            // wait on the tablet. Offline the server's half is frozen at what
            // last loaded, so on a fresh match it is empty while the outbox
            // holds real entries: those count, or the undo is dead exactly
            // when the referee needs it.
            data-testid="undo-last-entry"
            disabled={events.length === 0 || undo.busy}
            onClick={undo.undo}
            data-pad-key={PAD_KEYS.undo}
            // `info`, not `danger`: undoing the last entry is a routine
            // correction a referee makes constantly.
            className={`${SMALL} border-info bg-info/15 text-info hover:bg-info/30 active:bg-info/40`}
          >
            ↶ {t('scoring.corrections.clearLastExchange')}
          </button>
        )}
        {!readOnly && <ClosingButtons {...props} />}
      </div>
    </div>
  );
}

/** Why the last undo took nothing back, or that it went for review. */
function UndoMessages({ undo }: { undo: UndoLast }) {
  return (
    <>
      {undo.error && (
        <p className="pb-2 text-center text-sm text-danger" role="alert">
          {undo.error}
        </p>
      )}
      {undo.notice && (
        <p className="pb-2 text-center text-sm text-info" role="status">
          {undo.notice}
        </p>
      )}
    </>
  );
}

/** The entry the last undo took back, until the bout gets a new entry. Always there, to be read out. */
function TookBack({ undo }: { undo: UndoLast }) {
  const { t } = useI18n();
  const words = (() => {
    if (!undo.took || !undo.tookIsNews) return '';
    return undo.took.label
      ? t('scoring.lice.tookBack', { entry: undo.took.label })
      : t('scoring.lice.tookBackUnnamed');
  })();
  return (
    <p role="status" data-testid="took-back" className="line-clamp-2 max-w-xs text-sm text-info">
      {words}
    </p>
  );
}

/** The newest line of the bout's list. A tap opens the whole list. */
function LastEntry(props: PadBottomBarProps) {
  const { events, scoring } = props;
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const last = events[0];
  // Hits and cards: a protest is a row of the list, not an exchange. The undo
  // keeps reading the whole list: a protest is an entry of the bout.
  const entriesCounted = events.filter((e) => e.kind !== 'protest').length;

  return (
    <>
      <button
        type="button"
        data-testid="last-entry"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        className="flex min-h-[44px] min-w-0 flex-1 basis-56 flex-col justify-center rounded-lg border border-border bg-surface px-3 py-1 text-left hover:border-muted"
      >
        <span className="line-clamp-2 text-sm font-semibold text-foreground pad-lg:text-lg">
          {last
            ? t('scoring.lice.lastEntry', { entry: eventLine(last, t) })
            : t('scoring.lice.noEntryYet')}
        </span>
        {!scoring.historyUnread && (
          <span className="text-xs text-muted">
            {t('scoring.lice.exchangesCount', { count: String(entriesCounted) })}
          </span>
        )}
      </button>
      <HistoryWindow {...props} open={open} onClose={() => setOpen(false)} />
    </>
  );
}

function HistoryWindow({
  open,
  onClose,
  events,
  redColour,
  blueColour,
}: PadBottomBarProps & { open: boolean; onClose: () => void }) {
  const { t } = useI18n();
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('scoring.lice.eventsHeader')}
      size="lg"
      footer={
        <button
          type="button"
          onClick={onClose}
          className={`${SMALL} border-border bg-surface text-foreground hover:bg-border`}
        >
          {t('scoring.result.close')}
        </button>
      }
    >
      <BoutHistory
        events={events}
        redColour={redColour}
        blueColour={blueColour}
        className="max-h-[55vh]!"
      />
    </Modal>
  );
}

/** Reset, the step of a level bout, and End: each shows only where it can act. */
function ClosingButtons(props: PadBottomBarProps) {
  const { clockState, clockLoading, onClockAction, isBestOf, duels, onEndRound, capReached } =
    props;
  const { t } = useI18n();
  const status = clockState?.status ?? 'idle';

  return (
    <>
      <ResetButton {...props} />
      <LevelStepButton {...props} />
      {/* In best-of, the End button ends the current ROUND on time (leader wins; the server
          completes the match only when the series clinches). */}
      {status !== 'idle' && status !== 'ended' && (
        <button
          type="button"
          data-testid="clock-end-button"
          disabled={clockLoading}
          onClick={() => (isBestOf ? onEndRound() : onClockAction('end'))}
          data-due={capReached}
          // Solid when it is due. It never ends the bout by itself: a hit can still be undone.
          className={`${SMALL} border-danger ${
            capReached
              ? 'bg-danger text-danger-foreground hover:bg-danger-hover'
              : 'bg-danger/15 text-danger hover:bg-danger/30 active:bg-danger/40'
          }`}
        >
          {isBestOf
            ? t(duels ? 'scoring.rounds.endDuel' : 'scoring.rounds.endRound')
            : t('scoring.clock.endMatch')}
        </button>
      )}
    </>
  );
}

/**
 * Reset, at a halt, behind a question. Not once a level step is taken ("Reset + chain",
 * 2026-10-16): the server refuses it, as a Reset would put regulation time back under a chain
 * already at its next step. A Reopen keeps the chain.
 */
function ResetButton({
  clockState,
  clockLoading,
  pressesWaiting,
  onClockAction,
}: PadBottomBarProps) {
  const { t } = useI18n();
  const [asked, setAsked] = useState(false);
  if (clockState?.status !== 'halted' || (clockState.levelResolutionSteps ?? 0) !== 0) return null;
  return (
    <>
      <button
        type="button"
        data-testid="clock-reset-button"
        disabled={clockLoading || pressesWaiting}
        onClick={() => setAsked(true)}
        className={`${SMALL} border-border bg-surface text-foreground-secondary hover:bg-border active:bg-muted/40`}
      >
        {t('scoring.clock.reset')}
      </button>
      <ConfirmDialog
        open={asked}
        onConfirm={() => {
          onClockAction('reset_clock');
          setAsked(false);
        }}
        onCancel={() => setAsked(false)}
        title={t('scoring.clock.resetConfirmTitle')}
        description={t('scoring.clock.resetConfirmBody')}
        confirmLabel={t('scoring.clock.resetConfirmAction')}
        cancelLabel={t('scoring.clock.resetConfirmCancel')}
        danger
      />
    </>
  );
}

/**
 * The remedy this LEVEL bout is waiting on. Shown only when the phase's chain offers one AND the
 * bout's time has run out — a pool bout, whose chain is a single draw, keeps the buttons it has
 * always had, and no bout offers its remedy early. The step is a row of the tablet's queue, so it
 * never waits for a press before it. The SERVER still decides whether it applies.
 *
 * It reads the LIVE time (`useClockNow`): the fetched clock is refreshed after a successful action,
 * and a refused End is not one, so a bout crossing its limit would grow no button until something
 * else happened to refetch. A component of its own, so that only it is drawn again at each tick.
 */
function LevelStepButton({
  levelPending,
  onAdvanceLevelResolution,
  clockState,
  clockLoading,
  matchFormat,
  phaseType,
  matchNumberLabel,
}: PadBottomBarProps) {
  const { t } = useI18n();
  const now = useClockNow(clockState?.status ?? 'idle');
  const offeredRemedy = remedyToOffer(
    levelPending,
    elapsedActiveMs(clockState, now),
    matchFormat,
    phaseType,
    matchNumberLabel,
  );
  if (!offeredRemedy) return null;
  return (
    <button
      type="button"
      data-testid="level-resolution-button"
      data-remedy={offeredRemedy.kind}
      disabled={clockLoading}
      onClick={onAdvanceLevelResolution}
      className={`${SMALL} border-warning bg-warning/15 text-warning hover:bg-warning/30 active:bg-warning/40`}
    >
      {offeredRemedy.kind === 'extra_time'
        ? t('scoring.level.playExtraTime', { seconds: offeredRemedy.seconds })
        : t('scoring.level.playSuddenDeath')}
    </button>
  );
}
