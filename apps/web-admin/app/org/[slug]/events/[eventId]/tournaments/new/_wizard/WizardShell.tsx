'use client';

import { useI18n } from '@myclash/next-i18n/client';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AdminPageHeader, useLeaveGuard, useToast } from '@myclash/ui';
import { apiRequest, failureMessage } from '@myclash/api-client';
import { getPublicApiUrl } from '@/lib/api-url';
import { useEventStatus } from '../../../_hooks/useEventStatus';
import { CancelWizard } from './CancelWizard';
import { Step1Tournament } from './Step1Tournament';
import { Step2Format } from './Step2Format';
import { Step3MatchRules } from './Step3MatchRules';

export type Step = 1 | 2 | 3;

interface Props {
  slug: string;
  eventId: string;
  initialTournamentId: string | null;
  initialStep: Step;
}

/**
 * The creation wizard (wizard plan, decisions 1 and 6): only what makes this Tournament different,
 * on three steps that share their fields and their names with the first three settings tabs. The
 * first step makes a draft; the last one opens its settings, which hold the rest.
 */
export function WizardShell({ slug, eventId, initialTournamentId, initialStep }: Props) {
  const { t } = useI18n();
  const router = useRouter();
  // An archived Event: the server refuses every save of the wizard (ruling 377).
  const { isReadOnly: readOnly } = useEventStatus(eventId);
  // The open step holds edits not saved: a step back, a link and closing the browser tab ask first.
  const [dirty, setDirty] = useState(false);
  const { askToLeave, confirmDialog } = useLeaveGuard(dirty, { t, navigate: router.push });
  // Its save is out: the step closes, and so do the ways to another step, until it is answered.
  const [busy, setBusy] = useState(false);
  const { tournamentId, step, setStep, open, here } = useWizardStep(
    initialTournamentId,
    initialStep,
  );
  const publish = usePublish();
  const list = `/org/${slug}/events/${eventId}/tournaments`;

  async function goTo(passed: Step) {
    if (await askToLeave()) setStep(passed);
  }
  async function finish(id: string, andPublish: boolean) {
    await publish(id, andPublish);
    if (here.current) router.push(`${list}/${id}/settings`);
  }

  return (
    <main className="mx-auto w-full max-w-2xl px-6 py-12 lg:px-8">
      <AdminPageHeader
        eyebrow={t('organizer.tournaments.wizard.eyebrow')}
        title={t('organizer.tournaments.wizard.title')}
      />
      <StepIndicator {...{ step, busy }} onStep={(passed) => void goTo(passed)} />
      <div className="rounded-lg border border-border bg-surface p-6 shadow-sm">
        <OpenStep
          {...{ step, eventId, tournamentId, readOnly }}
          onStep={(passed) => void goTo(passed)}
          onDirtyChange={setDirty}
          onBusyChange={setBusy}
          onOpen={open}
          onFinish={finish}
        />
      </div>
      <CancelWizard {...{ tournamentId, dirty, readOnly, busy, list }} />
      {confirmDialog}
    </main>
  );
}

/**
 * The draft and its step. The race handled: an answer that lands after the organiser left by a link
 * opens nothing, and does not write the step into the address of the page they are on now (`here`).
 */
function useWizardStep(initialTournamentId: string | null, initialStep: Step) {
  const [tournamentId, setTournamentId] = useState(initialTournamentId);
  const [step, setStep] = useState(initialStep);
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);

  /** Opens `next` of the draft, and puts it in the address: a reload opens the same step. */
  function open(id: string, next: Step) {
    if (!here.current) return;
    window.history.replaceState(null, '', `${window.location.pathname}?id=${id}&step=${next}`);
    setTournamentId(id);
    setStep(next);
  }
  return { tournamentId, step, setStep, open, here };
}

/** The step on screen. A later step needs the draft the first one makes. */
function OpenStep({
  step,
  eventId,
  tournamentId,
  readOnly,
  onStep,
  onOpen,
  onFinish,
  onDirtyChange,
  onBusyChange,
}: {
  step: Step;
  eventId: string;
  tournamentId: string | null;
  readOnly: boolean;
  /** Back, to a step already saved. */
  onStep: (step: Step) => void;
  /** On, once the step before is saved. */
  onOpen: (id: string, step: Step) => void;
  onFinish: (id: string, publish: boolean) => Promise<void>;
  onDirtyChange: (dirty: boolean) => void;
  onBusyChange: (busy: boolean) => void;
}) {
  const shared = { readOnly, onDirtyChange, onBusyChange };
  if (step === 1 || !tournamentId) {
    return (
      <Step1Tournament {...{ eventId, tournamentId, ...shared }} onSaved={(id) => onOpen(id, 2)} />
    );
  }
  if (step === 2) {
    return (
      <Step2Format
        {...{ eventId, tournamentId, ...shared }}
        onBack={() => onStep(1)}
        onNext={() => onOpen(tournamentId, 3)}
      />
    );
  }
  return (
    <Step3MatchRules
      {...{ tournamentId, ...shared }}
      onBack={() => onStep(2)}
      onFinish={(publish) => onFinish(tournamentId, publish)}
    />
  );
}

/**
 * The finish's one toast (O14). The settings open either way, after the publish answered: the
 * Tournament does exist. What the organiser must not believe is that a refused publish left it
 * live: ONE toast says what it is, never a green "saved" beside a red reason.
 */
function usePublish() {
  const { t } = useI18n();
  const toast = useToast();
  return async (id: string, andPublish: boolean) => {
    if (!andPublish) {
      toast.success(t('organizer.tournaments.wizard.savedDraftToast'));
      return;
    }
    const r = await apiRequest(getPublicApiUrl(), `/api/v1/tournaments/${id}`, {
      method: 'PATCH',
      body: { status: 'published' },
    });
    if (r.ok) {
      toast.success(t('organizer.tournaments.wizard.publishedToast'));
      return;
    }
    const reason = failureMessage(r, t, t('organizer.tournaments.wizard.publishFailedReason'));
    toast.error(t('organizer.tournaments.wizard.publishFailedToast', { reason: reason ?? '' }));
  };
}

/** The three steps; one already passed opens again by a click. */
function StepIndicator({
  step,
  busy,
  onStep,
}: {
  step: Step;
  busy: boolean;
  onStep: (step: Step) => void;
}) {
  const { t } = useI18n();
  const steps: Array<[Step, string]> = [
    [1, t('organizer.tournaments.settings.tabs.tournament')],
    [2, t('organizer.tournaments.settings.tabs.format')],
    [3, t('organizer.tournaments.settings.tabs.matchRules')],
  ];
  return (
    <ol className="flex items-center gap-2 mt-6 mb-8 text-xs font-medium">
      {steps.map(([n, name]) => {
        const passed = n < step;
        const tone = passed
          ? 'bg-border text-foreground-secondary cursor-pointer'
          : n === step
            ? 'bg-accent text-accent-foreground'
            : 'bg-background text-muted';
        return (
          <li key={n}>
            <button
              type="button"
              disabled={!passed || busy}
              aria-current={n === step ? 'step' : undefined}
              onClick={() => onStep(n)}
              className={`flex items-center gap-1 rounded-full px-3 py-1.5 ${tone}`}
            >
              <span>
                {n}/{steps.length}
              </span>
              <span>{name}</span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}
