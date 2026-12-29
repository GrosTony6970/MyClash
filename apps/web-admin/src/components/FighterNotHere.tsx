'use client';

import { useEffect, useState } from 'react';
import { Button, Modal, nameOrUnknown, useToast } from '@myclash/ui';
import { formatTime } from '@myclash/time';
import { useI18n } from '@myclash/next-i18n/client';
import { apiRequest, failureMessage } from '@myclash/api-client';
import {
  forfeitingSide,
  type BoutSideColumns,
} from '../../app/org/[slug]/events/[eventId]/matches/[matchId]/forfeiting-side';
import { getPublicApiUrl } from '@/lib/api-url';
import { recordNotHere, type NotHereBout, type NotHereChoice } from '@/lib/fighter-not-here';
import { useOrganizerSelectedEvent } from './organizer-event-context';
import { ReadFailed } from './ReadFailed';

type Corner = 'red' | 'blue';

interface Props {
  matchId: string;
  eventId: string;
  /** The next bout that waits on the same piste: "later" changes places with it. */
  next: { matchId: string; label: string; scheduledAt: string | null } | null;
  readOnly: boolean;
  onDone: () => void;
}

/**
 * A Fighter is called and does not come (UX U5): one press, two answers. The organiser had to know
 * that a forfeit "Voluntary", a withdrawal or a drag on the schedule was the way.
 */
export function FighterNotHere(props: Props) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={props.readOnly}
        onClick={() => setOpen(true)}
      >
        {t('organizer.notHere.button')}
      </Button>
      {open && <NotHereWindow {...props} onClose={() => setOpen(false)} />}
    </>
  );
}

interface Names {
  redName?: string | null;
  blueName?: string | null;
  roundCode?: string | null;
  tournamentId?: string | null;
}

type BoutRead = { bout: NotHereBout & BoutSideColumns; names: Names };
type WindowProps = Props & { onClose: () => void };

/** The bout as it is now: the board's row holds no Registration, and may be seconds old. */
function useBout(matchId: string) {
  const { t } = useI18n();
  const [read, setRead] = useState<BoutRead | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const init = { signal: controller.signal };
    const path = `/api/v1/matches/${matchId}`;
    void Promise.all([
      apiRequest<NotHereBout & BoutSideColumns>(getPublicApiUrl(), path, init),
      apiRequest<Names>(getPublicApiUrl(), `${path}/summary`, init),
    ]).then(([bout, names]) => {
      if (bout.ok && names.ok) {
        setRead({ bout: bout.data, names: names.data });
        setError(null);
        return;
      }
      const failed = bout.ok ? names : bout;
      if (!failed.ok) setError(failureMessage(failed, t, t('organizer.matchDetail.boutUnread')));
    });
    return () => controller.abort();
  }, [matchId, t, attempt]);
  return { read, error, retry: () => setAttempt((n) => n + 1) };
}

/** The two answers, and what recording them said. */
function useNotHere({ eventId, next, onDone, onClose }: WindowProps, read: BoutRead | null) {
  const { t } = useI18n();
  const toast = useToast();
  const [corner, setCorner] = useState<Corner | null>(null);
  const [choice, setChoice] = useState<NotHereChoice | null>(null);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const nameOf = (side: Corner) => nameOrUnknown(read?.names[`${side}Name`], 'fighter', t);
  const swap = read?.bout.lice_id && read.bout.scheduled_at && next?.scheduledAt ? next : null;
  const ready = read !== null && choice !== null && corner !== null;

  async function record() {
    if (!ready) return;
    const { bout, names } = read;
    setBusy(true);
    setRefusal(null);
    const said = await recordNotHere(
      {
        ...{ choice, eventId, bout, next: swap, tournamentId: names.tournamentId },
        side: forfeitingSide(bout, corner),
      },
      t,
    );
    setBusy(false);
    if (!said.recorded) {
      setRefusal(said.refusal);
      return;
    }
    // In a toast: the bout is over now, so its row folds and this window goes with it.
    if (said.refusal) toast.error(said.refusal);
    else toast.success(t(`organizer.notHere.done.${choice}`, { name: nameOf(corner) }));
    onClose();
    onDone();
  }

  const choices: NotHereChoice[] = swap ? ['later', 'forfeit', 'out'] : ['forfeit', 'out'];
  return {
    ...{ corner, setCorner, choice, setChoice, choices, swap },
    ...{ busy, ready, refusal, nameOf, record },
  };
}

function NotHereWindow(props: WindowProps) {
  const { t } = useI18n();
  const { read, error, retry } = useBout(props.matchId);
  const answers = useNotHere(props, read);
  const { busy, ready, refusal, record } = answers;
  return (
    <Modal
      open
      onClose={props.onClose}
      busy={busy}
      size="sm"
      title={t('organizer.notHere.title', { bout: read?.names.roundCode ?? '' })}
      footer={
        <>
          <Button type="button" variant="outline" onClick={props.onClose} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button
            type="button"
            variant="primary"
            onClick={() => void record()}
            disabled={busy || !ready}
          >
            {t('organizer.notHere.record')}
          </Button>
        </>
      }
    >
      {error && !read && <ReadFailed message={error} onRetry={retry} />}
      {!read && !error && <p className="text-sm text-muted">{t('common.loading')}</p>}
      {read && <Questions {...answers} />}
      {refusal && (
        <p role="alert" className="mt-3 text-sm font-medium text-danger">
          {refusal}
        </p>
      )}
    </Modal>
  );
}

function Questions({
  corner,
  setCorner,
  choice,
  setChoice,
  choices,
  swap,
  nameOf,
}: ReturnType<typeof useNotHere>) {
  const { t, locale } = useI18n();
  const { currentEvent } = useOrganizerSelectedEvent();
  const after = {
    bout: swap?.label ?? '',
    time: swap?.scheduledAt
      ? formatTime(swap.scheduledAt, locale, undefined, currentEvent?.timezone)
      : '',
  };
  return (
    <div className="space-y-5">
      <Radios
        legend={t('organizer.notHere.who')}
        options={(['red', 'blue'] as const).map((side) => ({ value: side, label: nameOf(side) }))}
        value={corner}
        onChange={setCorner}
      />
      <Radios
        legend={t('organizer.notHere.what')}
        options={choices.map((value) => ({
          value,
          label: t(`organizer.notHere.choice.${value}`),
          help: t(`organizer.notHere.help.${value}`, after),
        }))}
        value={choice}
        onChange={setChoice}
      />
    </div>
  );
}

/** One question. Nothing is ticked in advance: an interrupted organiser records nothing (UX U1). */
function Radios<V extends string>({
  legend,
  options,
  value,
  onChange,
}: {
  legend: string;
  options: Array<{ value: V; label: string; help?: string }>;
  value: V | null;
  onChange: (value: V) => void;
}) {
  return (
    <fieldset className="space-y-2">
      <legend className="mb-2 text-sm font-semibold text-foreground">{legend}</legend>
      {options.map((option) => (
        <label
          key={option.value}
          className="flex cursor-pointer items-start gap-3 rounded-md border border-border px-3 py-2 text-sm hover:bg-background"
        >
          <input
            type="radio"
            name={legend}
            className="mt-0.5"
            checked={value === option.value}
            onChange={() => onChange(option.value)}
          />
          <span>
            <span className="font-medium text-foreground">{option.label}</span>
            {option.help && <span className="block text-xs text-muted">{option.help}</span>}
          </span>
        </label>
      ))}
    </fieldset>
  );
}
