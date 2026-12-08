'use client';

import { Modal } from '@myclash/ui';
import type { SeriesPlan } from '@myclash/types';
import { CornerDot } from './CornerDot';
import { useI18n } from '@myclash/next-i18n/client';
import type { UndoLast } from '../hooks/useUndoLast';
import { ProtestPair, type ProtestPairProps } from './ProtestButton';

/**
 * The screens that stand between the official and the clock: the question on
 * an early End, the resume warning and the break between two rounds.
 *
 * All are the shared `Modal`, and that is the point. The Space bar asks the
 * page for an open dialog before it touches the clock (`MatchView`). The last two
 * were plain `div`s, so Space found none and resumed the clock behind the
 * "Round complete" screen while nobody fought.
 *
 * A dialog takes the keyboard focus, and Space presses the focused button. So
 * the ORDER of the buttons is a decision, not a layout.
 */

interface EndEarlyDialogProps {
  open: boolean;
  onClose: () => void;
  onEndMatch: () => void;
}

/**
 * "End match" was pressed before the cap or the time (`end-guard.ts`): the
 * official says whether that was meant.
 *
 * Close comes FIRST, as on the resume warning, so the focus lands on it: a
 * Space after a slip closes the question and ends nothing.
 */
export function EndEarlyDialog({ open, onClose, onEndMatch }: EndEarlyDialogProps) {
  const { t } = useI18n();
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('scoring.endGuard.title')}
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] rounded-lg border-2 border-border bg-surface px-4 py-2 text-sm font-bold text-foreground-secondary hover:bg-border"
          >
            {t('scoring.result.close')}
          </button>
          <button
            type="button"
            data-testid="end-early-confirm"
            onClick={onEndMatch}
            className="min-h-[44px] rounded-lg border-2 border-danger bg-danger/15 px-4 py-2 text-sm font-bold text-danger hover:bg-danger/30"
          >
            {t('scoring.clock.endMatch')}
          </button>
        </>
      }
    >
      <p className="text-sm text-foreground-secondary">{t('scoring.endGuard.message')}</p>
    </Modal>
  );
}

interface ResumeGuardDialogProps {
  open: boolean;
  onClose: () => void;
  onContinue: () => void;
  /** A best-of bout: the End of this warning ends the ROUND, and says so. */
  endsRound: boolean;
  /** A series of duels (the plan's `duels`): the round it ends is a duel, and it says "duel". */
  duels: boolean;
  onEnd: () => void;
}

/**
 * The ruleset says the clock should not restart at zero remaining or inside
 * the soft zone: the official decides.
 *
 * Close comes FIRST, so the focus lands on it (operator, 2026-10-09). With
 * "Continue anyway" first, Space twice restarted the clock and the warning
 * protected nothing.
 *
 * On a best-of bout the End reads "End round" (operator, 2026-10-10). It read
 * "End match" and ended the clock: the bout was completed with no winner and
 * no round closed. A series of duels says "End duel", as its End button does (slice 6).
 */
export function ResumeGuardDialog({
  open,
  onClose,
  onContinue,
  endsRound,
  duels,
  onEnd,
}: ResumeGuardDialogProps) {
  const { t } = useI18n();
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('scoring.resumeGuard.title')}
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] rounded-lg border-2 border-border bg-surface px-4 py-2 text-sm font-bold text-foreground-secondary hover:bg-border"
          >
            {t('scoring.result.close')}
          </button>
          <button
            type="button"
            onClick={onEnd}
            className="min-h-[44px] rounded-lg border-2 border-danger bg-danger/15 px-4 py-2 text-sm font-bold text-danger hover:bg-danger/30"
          >
            {duels
              ? t('scoring.rounds.endDuel')
              : t(endsRound ? 'scoring.rounds.endRound' : 'scoring.resumeGuard.endMatch')}
          </button>
          <button
            type="button"
            onClick={onContinue}
            className="min-h-[44px] rounded-lg border-2 border-warning bg-warning/15 px-4 py-2 text-sm font-bold text-warning hover:bg-warning/30"
          >
            {t('scoring.resumeGuard.continueAnyway')}
          </button>
        </>
      }
    >
      <p className="text-sm text-foreground-secondary">
        {duels
          ? t('scoring.resumeGuard.messageDuel')
          : t(endsRound ? 'scoring.resumeGuard.messageRound' : 'scoring.resumeGuard.message')}
      </p>
    </Modal>
  );
}

/**
 * Escape and a tap on the backdrop close a `Modal`. The break between two
 * rounds has one way out, "Start round N+1": anything else would leave a bout
 * that takes no hit behind a screen that is gone.
 */
const staysOpen = () => {};

interface RoundBreakDialogProps {
  open: boolean;
  /** The screen's one plan: a series of duels words the break as duels (no next pair, call 34). */
  plan: SeriesPlan;
  /** The round that just closed. */
  round: number;
  /** The ROUND's winner, or null when the row does not say. `hex` is their corner's colour. */
  winner: { name: string; hex: string } | null;
  redScore: number;
  blueScore: number;
  redRoundWins: number;
  blueRoundWins: number;
  redColor: string;
  blueColor: string;
  /** The TABLET closed this round: the server has not confirmed it (operator, 2026-10-10). */
  unconfirmed: boolean;
  error: string | null;
  /** "Undo last entry" of the bout: the same undo as the controls' (`useUndoLast`). */
  undo: UndoLast;
  /** An undo cancelled an entry and this round stays closed: the sentence that says so. */
  undone: string | null;
  /** Both Fighters' protest buttons: a Fighter protests a call between rounds too. */
  protests: ProtestPairProps;
  onStart: () => void;
}

/** The break's title: the round's; a duel's names its winner's team, or says it was drawn. */
function breakTitle(
  t: ReturnType<typeof useI18n>['t'],
  plan: SeriesPlan,
  round: number,
  winner: RoundBreakDialogProps['winner'],
) {
  const at = { round: String(round) };
  if (!plan.duels) return t('scoring.rounds.roundComplete', at);
  return winner
    ? t('scoring.rounds.duelComplete', { ...at, team: winner.name })
    : t('scoring.rounds.duelDrawn', at);
}

/**
 * The round's winner, in the page's ink, beside their corner's colour (D38). Not on a duel's break:
 * its title names the winner's team already.
 */
function RoundWinner({ name, hex }: { name: string; hex: string }) {
  return (
    <p className="mb-2 inline-flex items-center gap-2 text-2xl font-black text-foreground">
      <span aria-hidden>🏆</span>
      <CornerDot hex={hex} className="h-3.5 w-3.5" />
      {name}
    </p>
  );
}

/** The rounds each side has won, each beside its side's colour (D38: the colour is never the ink). */
function SeriesTally({
  label,
  red,
  blue,
}: {
  label: string;
  red: [number, string];
  blue: [number, string];
}) {
  return (
    <p className="inline-flex items-center gap-1.5 text-sm font-semibold text-foreground-secondary">
      {label}
      <CornerDot hex={red[1]} />
      <span className="text-foreground">{red[0]}</span>
      {' – '}
      <span className="text-foreground">{blue[0]}</span>
      <CornerDot hex={blue[1]} />
    </p>
  );
}

/** The TABLET closed the round: the server has not confirmed it (operator, 2026-10-10). */
function ClosedOnTablet() {
  const { t } = useI18n();
  return (
    <p
      role="status"
      data-testid="round-closed-on-tablet"
      className="mb-4 rounded-lg bg-warning/15 px-3 py-2 text-sm font-bold text-warning"
    >
      {t('scoring.rounds.closedOnTablet')}
    </p>
  );
}

/**
 * Best-of round break: a round ended without clinching the match. Shows the
 * round's result and lets the official start the next round, which resets the
 * clock and the score to 0–0.
 *
 * "Start round" is a row of the tablet's queue: the screen closes at the tap,
 * with a network or with none, so the button is never disabled. For a team
 * bout it stays up until "Who starts?", opened over it, is answered; Cancel
 * leaves it up (slice 2b). (A disabled
 * button here left the focus on "End round" behind the screen, and Space
 * pressed that.)
 *
 * "Undo last entry" comes SECOND (operator, 2026-10-11): a hit tapped on the
 * wrong side that took a fighter to the cap is taken back here, and the round
 * is open again. The focus stays on "Start round", the first button. The undo
 * is never disabled either: a tap while one is out does nothing, and one undo
 * lands per break (`useUndoLast`). A round "End round" closed is another case:
 * while that press waits on the tablet the undo is refused, and once the server
 * holds it the server judges the undo: the round stays closed, the screen stays
 * up, and it says which entry was cancelled (`undone`).
 *
 * The protest buttons of both Fighters come LAST, under the two: the dialog
 * gives its focus to its first button, and a Space there must start the round,
 * never record a protest.
 */
export function RoundBreakDialog({
  open,
  plan,
  round,
  winner,
  redScore,
  blueScore,
  redRoundWins,
  blueRoundWins,
  redColor,
  blueColor,
  unconfirmed,
  error,
  undo,
  undone,
  protests,
  onStart,
}: RoundBreakDialogProps) {
  const { t } = useI18n();
  return (
    <Modal
      open={open}
      onClose={staysOpen}
      title={breakTitle(t, plan, round, winner)}
      footer={
        <div className="flex w-full flex-col gap-3">
          <div className="flex justify-end gap-2">
            <RoundBreakButtons plan={plan} round={round} undo={undo} onStart={onStart} />
          </div>
          <ProtestPair {...protests} />
        </div>
      }
    >
      <div className="text-center">
        {winner && !plan.duels && <RoundWinner name={winner.name} hex={winner.hex} />}
        <p className="mb-4 font-mono text-2xl font-bold text-foreground-secondary">
          {redScore} – {blueScore}
        </p>
        {unconfirmed && <ClosedOnTablet />}
        <SeriesTally
          label={t(plan.duels ? 'scoring.rounds.duelsTally' : 'scoring.rounds.seriesTally')}
          red={[redRoundWins, redColor]}
          blue={[blueRoundWins, blueColor]}
        />
        {error && <p className="mt-3 text-sm font-normal text-danger">{error}</p>}
        <UndoSaid undo={undo} undone={undone} />
      </div>
    </Modal>
  );
}

/** What the undo said: why it took nothing, or what it took from a round that stays closed. */
function UndoSaid({ undo, undone }: Pick<RoundBreakDialogProps, 'undo' | 'undone'>) {
  return (
    <>
      {undo.error && (
        <p role="alert" className="mt-3 text-sm font-normal text-danger">
          {undo.error}
        </p>
      )}
      {undo.notice && (
        <p role="status" className="mt-3 text-sm font-normal text-info">
          {undo.notice}
        </p>
      )}
      {undone && (
        <p
          role="status"
          data-testid="round-break-undone"
          className="mt-3 text-sm font-normal text-info"
        >
          {undone}
        </p>
      )}
    </>
  );
}

/** The two buttons of the round break, "Start round" FIRST: the dialog gives it the focus. */
function RoundBreakButtons({
  plan,
  round,
  undo,
  onStart,
}: Pick<RoundBreakDialogProps, 'plan' | 'round' | 'undo' | 'onStart'>) {
  const { t } = useI18n();
  const next = { round: String(round + 1) };
  // Past the plan's count, the next duel is the extra one.
  const start = !plan.duels
    ? t('scoring.rounds.startRound', next)
    : round + 1 > plan.rounds
      ? t('scoring.rounds.startExtraDuel')
      : t('scoring.rounds.startDuel', next);
  return (
    <>
      <button
        type="button"
        data-testid="start-next-round"
        onClick={onStart}
        className="min-h-[44px] rounded-lg border-2 border-info bg-info/15 px-6 py-2 text-sm font-bold text-info hover:bg-info/30"
      >
        {start} →
      </button>
      <button
        type="button"
        data-testid="round-break-undo"
        onClick={undo.undo}
        className="min-h-[44px] rounded-lg border-2 border-border bg-surface px-4 py-2 text-sm font-bold text-foreground-secondary hover:bg-border"
      >
        ↶ {t('scoring.corrections.clearLastExchange')}
      </button>
    </>
  );
}
