'use client';

import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { PresentationStep } from '@myclash/types/presentation';
import { useI18n } from '@myclash/next-i18n/client';
import { useStepGuard } from '../hooks/use-step-guard';
import { sideMissing } from '../lib/bout-sides';
import { pressStep, type PressRefusal } from '../lib/presentation-press';
import type { MatchInfo } from './MatchView';

interface PresentationControlProps {
  match: MatchInfo;
  /** The bout's status on this pad (`boutStatusOnPad`): the tablet's own clock, before the server. */
  boutStatus: string;
  /** The server can be reached, as far as the pad knows. */
  online: boolean;
  apiUrl: string;
  /** The server took a press: the step is on the big screen. The page holds it. */
  onStep: (step: PresentationStep | null) => void;
  /** A refusal says that this pad's picture of the bout is old: read the bout, then its clock and lists. */
  readBout: () => void;
  readLists: () => void;
}

const LAST_STEP: PresentationStep = 4;

const REFUSAL_WORDS: Record<PressRefusal, string> = {
  offline: 'pad.presentation.needsNetwork',
  started: 'pad.presentation.started',
  not_offered: 'pad.presentation.notTaken',
  failed: 'pad.presentation.notTaken',
};

/**
 * The table referee presents the two sides of a final on the big screen, step by step (rulings
 * 1822, 1823). It is here only while the bout waits for its start: the tap on Start takes it away
 * at once, with a network or with none (1829). A press needs the network and is never kept (1830).
 */
export function PresentationControl(props: PresentationControlProps) {
  const { match, boutStatus } = props;
  const waits = boutStatus === 'scheduled' && !match.lockedAt && !match.eventOver;
  if (!match.presentable || !waits || sideMissing(match)) return null;
  // By bout: a press on its way, or a refusal, is not the next bout's.
  return <Steps key={match.id} {...props} step={match.presentationStep ?? null} />;
}

/** The one press on its way, and why the last one was refused. */
function usePress({ match, apiUrl, onStep, readBout, readLists }: PresentationControlProps) {
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<PressRefusal | null>(null);
  // The race: a second tap before the screen is drawn again. The state above is a draw late.
  const underWay = useRef(false);

  async function press(step: PresentationStep | null) {
    if (underWay.current) return;
    underWay.current = true;
    setBusy(true);
    const answer = await pressStep(apiUrl, match.id, step);
    underWay.current = false;
    setBusy(false);
    setRefusal(answer.ok ? null : answer.reason);
    if (answer.ok) return onStep(answer.step);
    // Read again only on these two. The server is well then: a read that meets a failing server
    // takes the bout off the pad.
    if (answer.reason === 'started' || answer.reason === 'not_offered') {
      readBout();
      readLists();
    }
  }
  return { press, busy, refusal };
}

/** Firefox presses a button at the release of Space, whatever its press did: Space is the clock's. */
function leaveSpaceToTheClock(event: KeyboardEvent) {
  if (event.code === 'Space') event.preventDefault();
}

/** Gives a button its tap: the press of a step, or nothing while it is off. */
type ButtonOf = (to: PresentationStep | null, off?: boolean) => Tap & { off: boolean };
type Tap = ReturnType<ReturnType<typeof useStepGuard>>;

function Steps(props: PresentationControlProps & { step: PresentationStep | null }) {
  const { match, online, step } = props;
  const { t } = useI18n();
  const { press, busy, refusal } = usePress(props);
  // A step's buttons stand where the last step's were: a double tap must not skip a Fighter.
  const guarded = useStepGuard(step);
  const buttonOf: ButtonOf = (to, off = false) => ({
    off: off || !online,
    ...guarded(off || !online ? null : () => press(to)),
  });
  const why = online ? refusal && REFUSAL_WORDS[refusal] : REFUSAL_WORDS.offline;
  // Beside the buttons and not under them: the Start below must not move under a finger.
  const notice = why && (
    <p role="status" data-testid="presentation-notice" className="text-sm font-bold text-warning">
      {t(why)}
    </p>
  );

  return (
    <div
      role="group"
      aria-label={t('pad.presentation.title')}
      aria-busy={busy}
      data-testid="presentation-control"
      onKeyUp={leaveSpaceToTheClock}
      className="mx-4 mt-3 flex flex-wrap items-center justify-center gap-2 aria-busy:opacity-70"
    >
      {step === null ? (
        <>
          <StepButton {...buttonOf(1)}>
            {match.redTeamId ? t('pad.presentation.presentTeams') : t('pad.presentation.present')}
          </StepButton>
          {notice}
        </>
      ) : (
        <Running match={match} step={step} buttonOf={buttonOf} notice={notice} />
      )}
    </div>
  );
}

const MAIN_PLACE = 'min-w-0 flex-1 md:max-w-sm';

/** What the big screen shows now, and the ways on from it. */
function Running({
  match,
  step,
  buttonOf,
  notice,
}: {
  match: MatchInfo;
  step: PresentationStep;
  buttonOf: ButtonOf;
  notice: ReactNode;
}) {
  const { t } = useI18n();
  // What each step shows, in their order.
  const shows = [
    match.redFighterName || t('scoring.lice.red'),
    match.blueFighterName || t('scoring.lice.blue'),
    t('pad.presentation.versus'),
    t('pad.presentation.comparison'),
  ];
  return (
    <>
      <div className="min-w-0 basis-full text-center md:flex-1 md:basis-0 md:text-left">
        <p
          role="status"
          data-testid="presentation-on-screen"
          className="line-clamp-2 break-words text-sm font-bold text-foreground"
        >
          {t('pad.presentation.onScreen', { name: shows[step - 1]! })}
        </p>
        {notice}
      </div>
      <StepButton {...buttonOf((step - 1) as PresentationStep, step === 1)}>
        {t('pad.presentation.back')}
      </StepButton>
      {step < LAST_STEP ? (
        <StepButton main {...buttonOf((step + 1) as PresentationStep)}>
          {t('pad.presentation.next', { name: shows[step]! })}
        </StepButton>
      ) : (
        // Its place stays empty: "Back" must not come under the finger that pressed "Next".
        <span className={MAIN_PLACE} />
      )}
      <StepButton {...buttonOf(null)}>{t('pad.presentation.stop')}</StepButton>
    </>
  );
}

/**
 * `aria-disabled`, not `disabled`: a button that goes off under the finger keeps the focus, so the
 * next Space still reaches the clock. A long name wraps, then is cut at two lines; the button's
 * accessible name keeps it whole. The main button is the neutral `strong` and not the red accent:
 * red is a side here, and it would stand under the other side's name.
 */
function StepButton({
  main = false,
  off,
  children,
  ...handlers
}: {
  /** The one that goes on to the next step. */
  main?: boolean;
  off: boolean;
  children: ReactNode;
} & Tap) {
  const look = main
    ? `${MAIN_PLACE} border-strong bg-strong text-strong-foreground hover:bg-strong-hover`
    : 'border-border bg-surface text-foreground hover:bg-border';
  return (
    <button
      type="button"
      aria-disabled={off}
      {...handlers}
      className={`min-h-[44px] min-w-[44px] rounded-lg border-2 px-4 py-2 text-sm font-bold touch-manipulation aria-disabled:opacity-40 ${look}`}
    >
      <span className="line-clamp-2 break-words">{children}</span>
    </button>
  );
}
