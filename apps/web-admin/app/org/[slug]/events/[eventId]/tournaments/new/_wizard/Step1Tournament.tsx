'use client';

import { useCallback, useEffect, useState } from 'react';
import { useI18n } from '@myclash/next-i18n/client';
import { useToast } from '@myclash/ui';
import { apiRequest, failureMessage, type ApiResult } from '@myclash/api-client';
import { useOrganizerSelectedEvent } from '@/components/organizer-event-context';
import { useWeaponOptions } from '@/hooks/useWeaponOptions';
import { getPublicApiUrl } from '@/lib/api-url';
import { kindRefusal } from '@/lib/named-refusal';
import { rulesChangeRefusal } from '@/lib/rules-change-refusal';
import type { EntrantKind } from '../../_shared/entrant-kind';
import { RulesFormState } from '../../_shared/RulesFormState';
import { sameForm, useDirtyReport } from '../../_shared/useSavedSnapshot';
import {
  NEW_TOURNAMENT,
  tournamentCreateBody,
  tournamentFormOf,
  tournamentSaveBody,
  type StartedFrom,
} from '../../_shared/tournament-form';
import { TournamentFields, type TournamentFieldsValue } from '../../_shared/TournamentFields';
import { StepNav, StepTitle, type StepProps } from './StepNav';
import { StartFrom } from './StartFrom';
import { slugify, typedForm } from './typed-form';
import { useStartFrom } from './useStartFrom';

const apiUrl = getPublicApiUrl();

/**
 * Step 1, what makes the Tournament itself: the fields of the settings Tournament tab. Next makes
 * the draft (with no ruleset and no penalty list: step 3 picks them), or saves it again when the
 * organiser comes back to it.
 */
export function Step1Tournament({
  eventId,
  tournamentId,
  onSaved,
  readOnly,
  ...report
}: StepProps & {
  eventId: string;
  /** The draft, once it exists: resumed from the list, or made by this step. */
  tournamentId: string | null;
  onSaved: (id: string) => void;
}) {
  const { t } = useI18n();
  const draft = useDraftForm(tournamentId, report.onDirtyChange);
  const start = useStartFrom(draft.fill);
  const { saving, send } = useSendStep(eventId, tournamentId, onSaved, start.source);
  useDirtyReport(saving, report.onBusyChange);
  const { form } = draft;

  return (
    <div className="space-y-4">
      <StepTitle>{t('organizer.tournaments.settings.tabs.tournament')}</StepTitle>
      {form ? (
        <fieldset disabled={saving} className="min-w-0 space-y-4">
          {!tournamentId && (
            <StartFrom
              eventId={eventId}
              value={start.picked}
              onPick={(id) => void start.pick(id)}
            />
          )}
          <TournamentFields
            value={form}
            onChange={draft.change}
            kindFixed={draft.entrantCount > 0}
            slugLocked={tournamentId !== null}
          />
        </fieldset>
      ) : (
        <RulesFormState
          status={draft.failed ? 'failed' : 'loading'}
          onRetry={draft.reload}
          failed={t('organizer.tournaments.wizard.draftReadFailed')}
        />
      )}
      <StepNav
        onNext={() => void (form && send(form, draft.storedKind))}
        nextLabel={t('actions.next')}
        nextTestId="tournament-create"
        busy={saving}
        held={!form?.name.trim() || start.reading}
        readOnly={readOnly}
      />
    </div>
  );
}

/** Next: the draft made or saved, or the refusal said in the reader's words. */
function useSendStep(
  eventId: string,
  tournamentId: string | null,
  onSaved: (id: string) => void,
  from: StartedFrom | null,
) {
  const { t } = useI18n();
  const toast = useToast();
  const { refetchEvents } = useOrganizerSelectedEvent();
  const [saving, setSaving] = useState(false);

  async function send(form: TournamentFieldsValue, storedKind: EntrantKind) {
    setSaving(true);
    const r = await sendStep(eventId, tournamentId, form, storedKind, from);
    setSaving(false);
    if (r.ok) {
      // The menu's Teams entry follows the Event's kinds of Tournament: read the list again. The
      // context keeps the newest answer, so an older read landing late cannot undo it.
      void refetchEvents();
      return onSaved(tournamentId ?? r.data.id);
    }
    const otherwise = tournamentId
      ? t('admin.common.updateFailed')
      : t('admin.common.createFailed');
    const message =
      kindRefusal(r, t) ?? rulesChangeRefusal(r, t) ?? failureMessage(r, t, otherwise);
    if (message) toast.error(message);
  }
  return { saving, send };
}

/** Makes the draft, or saves the one that exists. */
function sendStep(
  eventId: string,
  tournamentId: string | null,
  form: TournamentFieldsValue,
  storedKind: EntrantKind,
  from: StartedFrom | null,
): Promise<ApiResult<{ id: string }>> {
  return tournamentId
    ? apiRequest(apiUrl, `/api/v1/tournaments/${tournamentId}`, {
        method: 'PATCH',
        body: tournamentSaveBody(form, storedKind),
      })
    : apiRequest(apiUrl, `/api/v1/events/${eventId}/tournaments`, {
        method: 'POST',
        body: tournamentCreateBody(form, slugify(form.slug) || slugify(form.name), from),
      });
}

/**
 * The step's form: empty for a new Tournament, whose name fills the link name and the weapon
 * (`typedForm`), or the draft's own row. No form before that row is read: a Next over an empty one
 * would clear the draft's weapon, colour and caps.
 */
function useDraftForm(tournamentId: string | null, onDirtyChange?: (dirty: boolean) => void) {
  const weapons = useWeaponOptions();
  const [form, setForm] = useState<TournamentFieldsValue | null>(
    tournamentId ? null : NEW_TOURNAMENT,
  );
  const [stored, setStored] = useState(form);
  useDirtyReport(form !== null && !sameForm(form, stored), onDirtyChange);
  const [failed, setFailed] = useState(false);
  const [weaponPicked, setWeaponPicked] = useState(false);
  const [storedKind, setStoredKind] = useState<EntrantKind>('individual');
  const [entrantCount, setEntrantCount] = useState(0);

  const read = useCallback(() => {
    if (!tournamentId) return () => undefined;
    let live = true;
    void apiRequest<Record<string, unknown>>(apiUrl, `/api/v1/tournaments/${tournamentId}`).then(
      (r) => {
        if (!live) return;
        setFailed(!r.ok);
        if (!r.ok) return;
        const row = tournamentFormOf(r.data);
        setForm(row.form);
        setStored(row.form);
        setStoredKind(row.form.entrantKind);
        setEntrantCount(row.entrantCount);
      },
    );
    return () => {
      live = false;
    };
  }, [tournamentId]);
  useEffect(() => read(), [read]);

  function change(after: TournamentFieldsValue) {
    if (!form) return;
    if (after.weapon !== form.weapon) setWeaponPicked(true);
    setForm(tournamentId ? after : typedForm(form, after, weaponPicked ? null : weapons));
  }
  const reload = () => {
    setFailed(false);
    read();
  };
  /** Fills the form of a new Tournament from another one: not typed, so it implies nothing else. */
  const fill = (from: (form: TournamentFieldsValue) => TournamentFieldsValue) =>
    setForm((before) => before && from(before));
  return { form, change, fill, failed, reload, storedKind, entrantCount };
}
