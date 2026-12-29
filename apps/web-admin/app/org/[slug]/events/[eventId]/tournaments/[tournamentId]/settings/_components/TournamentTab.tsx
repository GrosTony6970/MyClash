'use client';

import { useI18n } from '@myclash/next-i18n/client';
import { useEffect, useState } from 'react';
import { useToast } from '@myclash/ui';
import { useOrganizerSelectedEvent } from '@/components/organizer-event-context';
import { ReadFailed } from '@/components/ReadFailed';
import { type EntrantKind } from '../../../_shared/entrant-kind';
import { TournamentFields } from '../../../_shared/TournamentFields';
import { TournamentLogoField } from '../../../_shared/TournamentLogoField';
import { apiRequest, failureMessage } from '@myclash/api-client';
import { getPublicApiUrl } from '@/lib/api-url';
import { kindRefusal } from '@/lib/named-refusal';
import { rulesChangeRefusal } from '@/lib/rules-change-refusal';
import {
  tournamentFormOf,
  tournamentSaveBody,
  type TournamentTabValue,
} from '../../../_shared/tournament-form';
import { useSavedSnapshot } from '../../../_shared/useSavedSnapshot';
import { PresentationField } from './PresentationField';
import type { TabProps } from './tab-props';

const apiUrl = getPublicApiUrl();

/**
 * The Tournament tab: the shared Tournament fields (kind, name, link name, weapon, colour, caps),
 * the bouts presented on the big screen, and the logo. Its rules live on Match rules (wizard plan,
 * D18).
 */
export function TournamentTab({
  tournamentId,
  readOnly,
  readOnlyWhy,
  onDirtyChange,
  onRulesSaved,
  onNameSaved,
}: TabProps & {
  /** The name the server took: the page's header shows it. */
  onNameSaved?: (name: string) => void;
}) {
  const { t } = useI18n();
  const toast = useToast();
  const { refetchEvents } = useOrganizerSelectedEvent();
  const [data, setData] = useState<TournamentTabValue | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  // The logo as read: it saves at once (`TournamentLogoField`), never through this tab's Save.
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  // Registrations plus teams, as read: above zero the kind is fixed (`entrant_kind_is_settled`).
  const [entrantCount, setEntrantCount] = useState(0);
  // The kind as last read or saved: a Save sends the kind only when the form changed it.
  const [storedKind, setStoredKind] = useState<EntrantKind>('individual');
  // The same for the bouts presented on the big screen.
  const [storedPresentation, setStoredPresentation] =
    useState<TournamentTabValue['presentationFrom']>(null);
  const markSaved = useSavedSnapshot(data, onDirtyChange);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let live = true;
    void apiRequest<Record<string, unknown>>(apiUrl, `/api/v1/tournaments/${tournamentId}`).then(
      (r) => {
        if (!live) return;
        setReadError(
          r.ok ? null : failureMessage(r, t, t('organizer.tournaments.wizard.draftReadFailed')),
        );
        if (!r.ok) return;
        const { form: fields, entrantCount: entrants, presentationFrom } = tournamentFormOf(r.data);
        const form = { ...fields, presentationFrom };
        setData(form);
        setStoredPresentation(presentationFrom);
        setLogoUrl((r.data['logo_url'] as string | null) ?? null);
        setEntrantCount(entrants);
        setStoredKind(form.entrantKind);
        markSaved(form);
      },
    );
    return () => {
      live = false;
    };
  }, [tournamentId, markSaved, attempt, t]);

  async function save() {
    if (!data) return;
    setSaving(true);
    try {
      const sent = data;
      const r = await apiRequest(apiUrl, `/api/v1/tournaments/${tournamentId}`, {
        method: 'PATCH',
        body: tournamentSaveBody(sent, storedKind, storedPresentation),
      });
      if (!r.ok) {
        // A switch to team under a live League link (ruling 981), a change of kind once the
        // Tournament has Pools or a bracket (ruling 1101), a kind settled by an entrant, and a
        // switch the stored rules refuse (`duels_on_individual`): said.
        const message =
          kindRefusal(r, t) ??
          rulesChangeRefusal(r, t) ??
          failureMessage(r, t, t('admin.common.saveFailed'));
        if (message) toast.error(message);
        return;
      }
      // The menu's Teams entry follows the Event's kinds of Tournament: a change of kind reads the
      // list again. The context keeps the newest answer, so an older read cannot undo it.
      if (sent.entrantKind !== storedKind) {
        setStoredKind(sent.entrantKind);
        void refetchEvents();
      }
      setStoredPresentation(sent.presentationFrom);
      // What was sent is saved: an edit made while the Save was out stays in the form, unsaved.
      markSaved(sent);
      onNameSaved?.(sent.name);
      onRulesSaved?.();
      toast.success(t('organizer.tournaments.settings.saved'));
    } finally {
      setSaving(false);
    }
  }

  if (!data && readError) {
    return <ReadFailed message={readError} onRetry={() => setAttempt((n) => n + 1)} />;
  }
  if (!data) return <p className="text-sm text-muted">{t('common.loading')}</p>;

  return (
    <div className="space-y-4">
      <h2 className="font-display font-semibold text-lg sm:text-xl text-foreground">
        {t('organizer.tournaments.settings.tabs.tournament')}
      </h2>

      <TournamentFields
        value={data}
        onChange={(fields) => setData({ ...data, ...fields })}
        kindFixed={entrantCount > 0}
        slugLocked
        disabled={readOnly}
      />
      {data.presentationFrom !== null && (
        <PresentationField
          value={data.presentationFrom}
          onChange={(presentationFrom) => setData({ ...data, presentationFrom })}
          disabled={readOnly}
        />
      )}
      <TournamentLogoField tournamentId={tournamentId} storedUrl={logoUrl} disabled={readOnly} />

      <button
        type="button"
        onClick={() => void save()}
        disabled={saving || readOnly}
        title={readOnlyWhy}
        className="rounded-md bg-accent px-4 py-2 text-sm font-semibold text-accent-foreground hover:bg-accent-hover disabled:opacity-50"
      >
        {saving ? t('common.saving') : t('organizer.tournaments.settings.save')}
      </button>
    </div>
  );
}
