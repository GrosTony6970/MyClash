'use client';

import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { PresentationStep } from '@myclash/types/presentation';
import { useI18n } from '@myclash/next-i18n/client';
import { useStepGuard } from '../hooks/use-step-guard';
import { blindApplies } from '../lib/blind-orders';
import { sideMissing } from '../lib/bout-sides';
import { pressStep, type PressRefusal } from '../lib/presentation-press';
import { refusalMessage, type Translate } from '../lib/refusal-copy';
import type { MatchInfo } from './MatchView';

interface PresentationControlProps {
  match: MatchInfo;
  /** The bout's status on this pad (`boutStatusOnPad`): the tablet's own clock, before the server. */
  boutStatus: string;
  /** The server can be reached, as far as the pad knows. */
  online: boolean;
  /** Both teams' declared orders are revealed on this tablet. */
  ordersRevealed: boolean;
  apiUrl: string;
  /** The server took a press: the step is on the big screen. The page holds it. */
  onStep: (step: PresentationStep | null) => void;
  /** A refusal says that this pad's picture of the bout is old: read the bout, then its clock and lists. */
  readBout: () => void;
  readLists: () => void;
}

const LAST_STEP: PresentationStep = 4;

const NO_ANSWER = 'pad.presentation.noAnswer';

function refusalWords(refusal: PressRefusal, t: Translate): string | null {
  switch (refusal.reason) {
    case 'no_answer':
      return t(NO_ANSWER);
    case 'started':
      return t('pad.presentation.started');
    case 'not_offered':
      return t('pad.presentation.notOffered');
    case 'refused':
      return refusalMessage(refusal.failure, t, NO_ANSWER);
  }
}

/** Where the control stood, and how high it was. */
interface Place {
  bout: string;
  height: number;
}

/**
 * The table referee presents the two sides of a final on the big screen, step by step (rulings
 * 1822, 1823). It is here only while the bout waits for its start: the tap on Start takes it away
 * at once, with a network or with none (1829). A press needs the network and is never kept (1830).
 *
 * Its place stays, empty, until the bout ends. "End match" stands under the clock's large button: when
 * the band goes, at the Start or at a halt, it comes under the finger of a quick second tap.
 */
export function PresentationControl(props: PresentationControlProps) {
  const { match, boutStatus } = props;
  const [place, setPlace] = useState<Place | null>(null);
  const inPlay = boutStatus === 'running' || boutStatus === 'paused';
  const kept = place?.bout === match.id && inPlay ? place : null;
  if (place !== kept) setPlace(kept);

  const waits = boutStatus === 'scheduled' && !match.lockedAt && !match.eventOver;
  if (match.presentable && waits && !sideMissing(match)) {
    const step = match.presentationStep ?? null;
    // By bout: a press on its way, or a refusal, is not the next bout's.
    return <Steps key={match.id} {...props} step={step} onGone={setPlace} />;
  }
  if (!kept) return null;
  return (
    <div
      aria-hidden
      data-testid="presentation-place"
      className="mx-4 mt-3"
      style={{ height: kept.height }}
    />
  );
}

/** The one press on its way, and what the pad says of the last one that was refused. */
function usePress(
  { match, apiUrl, online, onStep, readBout, readLists }: PresentationControlProps,
  step: PresentationStep | null,
) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  // It is about the step and the network of its press: with another one it says nothing true.
  const [about, setAbout] = useState({ step, online });
  if (about.step !== step || about.online !== online) {
    setAbout({ step, online });
    setRefusal(null);
  }
  // The race: a second tap before the screen is drawn again. The state above is a draw late.
  const underWay = useRef(false);

  async function press(to: PresentationStep | null) {
    if (underWay.current) return;
    underWay.current = true;
    setBusy(true);
    const answer = await pressStep(apiUrl, match.id, to);
    underWay.current = false;
    setBusy(false);
    setRefusal(answer.ok ? null : refusalWords(answer, t));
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

/**
 * The focus of a button that gives way goes to the button of the next step, or stays on the control
 * itself where there is none: "Back" must not come under the key that pressed "Next" either.
 */
function useKeptFocus(step: PresentationStep | null) {
  const control = useRef<HTMLDivElement>(null);
  const inside = useRef(false);
  useLayoutEffect(() => {
    if (!inside.current || document.activeElement !== document.body) return;
    const next = control.current?.querySelector<HTMLElement>('[data-next-step]');
    (next ?? control.current)?.focus();
  }, [step]);
  return {
    ref: control,
    tabIndex: -1,
    // React tells no blur of a button that it takes away itself.
    onFocus: () => void (inside.current = true),
    onBlur: () => void (inside.current = false),
  };
}

/** Firefox presses a button at the release of Space, whatever its press did: Space is the clock's. */
function leaveSpaceToTheClock(event: KeyboardEvent) {
  if (event.code === 'Space') event.preventDefault();
}

/** Gives a button its tap: the press of a step, or nothing while it is off. */
type ButtonOf = (to: PresentationStep | null, off?: boolean) => Tap & { off: boolean };
type Tap = ReturnType<ReturnType<typeof useStepGuard>>;

interface StepsProps extends PresentationControlProps {
  step: PresentationStep | null;
  /** The control goes away: where it stood. */
  onGone: (place: Place) => void;
}

function Steps(props: StepsProps) {
  const { match, online, step, onGone } = props;
  const { t } = useI18n();
  const { press, busy, refusal } = usePress(props, step);
  const { ref, ...focus } = useKeptFocus(step);
  const bout = match.id;
  // Read as it goes away, not as it is drawn: the tablet may have been turned since.
  useLayoutEffect(() => {
    const control = ref.current;
    return () => {
      if (control) onGone({ bout, height: control.offsetHeight });
    };
  }, [ref, bout, onGone]);
  // A step's buttons stand where the last step's were: a double tap must not skip a Fighter.
  const guarded = useStepGuard(step);
  const buttonOf: ButtonOf = (to, off = false) => ({
    off: off || !online,
    ...guarded(off || !online ? null : () => press(to)),
  });
  const why = online ? refusal : t('pad.presentation.needsNetwork');
  const shows = stepNames(match, t);

  return (
    <div
      ref={ref}
      {...focus}
      role="group"
      aria-label={t('pad.presentation.title')}
      aria-busy={busy}
      data-testid="presentation-control"
      onKeyUp={leaveSpaceToTheClock}
      className="mx-4 mt-3 flex flex-wrap items-center justify-center gap-2 aria-busy:opacity-70"
    >
      <Said shown={step === null ? null : shows[step - 1]!} why={why} />
      {step === null ? (
        <StepButton next {...buttonOf(1)}>
          {match.redTeamId ? t('pad.presentation.presentTeams') : t('pad.presentation.present')}
        </StepButton>
      ) : (
        <Running
          step={step}
          shows={shows}
          thenOrders={blindApplies(match) && props.ordersRevealed}
          buttonOf={buttonOf}
        />
      )}
    </div>
  );
}

/** What each step shows, in their order. */
const stepNames = (match: MatchInfo, t: Translate) => [
  match.redFighterName || t('scoring.lice.red'),
  match.blueFighterName || t('scoring.lice.blue'),
  t('pad.presentation.versus'),
  t('pad.presentation.comparison'),
];

/**
 * What the big screen shows now, and why a press did nothing. One region that is always there: a screen
 * reader says what comes into it, and not a region that comes with its words. Beside the buttons and not
 * under them: the Start below must not move under a finger.
 */
function Said({ shown, why }: { shown: string | null; why: string | null }) {
  const { t } = useI18n();
  const look = shown
    ? 'min-w-0 basis-full text-center md:flex-1 md:basis-0 md:text-left'
    : why
      ? 'order-last text-center'
      : 'sr-only';
  return (
    <div role="status" className={`text-sm font-bold ${look}`}>
      {shown && (
        <p
          data-testid="presentation-on-screen"
          className="line-clamp-2 break-words text-foreground"
        >
          {t('pad.presentation.onScreen', { name: shown })}
        </p>
      )}
      {why && (
        <p data-testid="presentation-notice" className="text-warning">
          {why}
        </p>
      )}
    </div>
  );
}

const MAIN_PLACE = 'min-w-0 flex-1 md:max-w-sm';

/** The ways on from the step on the big screen. */
function Running({
  step,
  shows,
  thenOrders,
  buttonOf,
}: {
  step: PresentationStep;
  shows: string[];
  /**
   * The scoreboard shows two declared orders until the Start, and the presentation covers it: after the
   * comparison the way on is "Stop" by another name (ruling 1846).
   */
  thenOrders: boolean;
  buttonOf: ButtonOf;
}) {
  const { t } = useI18n();
  return (
    <>
      <StepButton {...buttonOf((step - 1) as PresentationStep, step === 1)}>
        {t('pad.presentation.back')}
      </StepButton>
      {step < LAST_STEP ? (
        <StepButton main next {...buttonOf((step + 1) as PresentationStep)}>
          {t('pad.presentation.next', { name: shows[step]! })}
        </StepButton>
      ) : thenOrders ? (
        <StepButton main next {...buttonOf(null)}>
          {t('pad.presentation.next', { name: t('pad.presentation.declaredOrders') })}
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
  next = false,
  off,
  children,
  ...handlers
}: {
  /** The one that goes on to the next step. */
  main?: boolean;
  /** The one that takes the focus of a button that gives way to it. */
  next?: boolean;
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
      data-next-step={next || undefined}
      {...handlers}
      className={`min-h-[44px] min-w-[44px] rounded-lg border-2 px-4 py-2 text-sm font-bold touch-manipulation aria-disabled:opacity-40 ${look}`}
    >
      <span className="line-clamp-2 break-words">{children}</span>
    </button>
  );
}
