'use client';

import { useEffect, useRef, type FormEvent, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { Button, useConfirm, useLeaveGuard } from '@myclash/ui';
import { useI18n } from '@myclash/next-i18n/client';
import { PageAlert } from '@/components/PageAlert';
import { ReadFailed } from '@/components/ReadFailed';
import { useOrganizerSelectedEvent } from '@/components/organizer-event-context';
import { useEventStatus } from '../_hooks/useEventStatus';
import { AiSpendField, type AIUsage } from './AiSpendField';
import { DescriptionField } from './DescriptionField';
import { LogoField } from './LogoField';
import { SETTINGS_HASH } from './event-settings-form';
import { DateFields, IdentityFields, PlaceFields } from './SettingsFields';
import { useEventSettings, type EventSettingsState } from './useEventSettings';
import { VenuesField } from './VenuesField';

/** Brings the section to the top for a reader sent to it, once everything above it has its height. */
function useScrollToSettings(ready: boolean) {
  const section = useRef<HTMLElement>(null);
  const done = useRef(false);
  useEffect(() => {
    if (!ready || done.current || window.location.hash !== SETTINGS_HASH) return;
    done.current = true;
    section.current?.scrollIntoView();
  }, [ready]);
  return section;
}

function SettingsForm({
  eventId,
  settings,
  readOnly,
  ai,
}: {
  eventId: string;
  settings: EventSettingsState;
  readOnly: boolean;
  /** Null for a club with no AI key: the spending limit is then no field. */
  ai: ReactNode;
}) {
  const { t } = useI18n();
  const { form, edit, venues, busy, dirty, outcome, save } = settings;
  if (!form) return null;

  function submit(event: FormEvent) {
    event.preventDefault();
    void save();
  }

  return (
    <form onSubmit={submit} className="grid gap-4">
      <fieldset disabled={readOnly || busy} className="grid min-w-0 gap-4 sm:grid-cols-2">
        <IdentityFields form={form} edit={edit} />
        <DateFields form={form} edit={edit} />
        <PlaceFields form={form} edit={edit} />
        <VenuesField venues={venues} />
        <DescriptionField
          eventId={eventId}
          value={form.publicLandingMd}
          onChange={(publicLandingMd) => edit({ publicLandingMd })}
        />
        {ai}
      </fieldset>
      <PageAlert outcome={outcome} />
      <Button
        type="submit"
        variant="primary"
        className="w-fit"
        loading={busy}
        disabled={readOnly || !dirty}
        title={readOnly ? t('organizer.deletionRequest.archivedReadOnly') : undefined}
      >
        {t('organizer.events.save')}
      </Button>
    </form>
  );
}

/** The form and the logo, once the Event is read; until then, that it is not. */
function SettingsBody({
  eventId,
  settings,
  aiUsage,
}: {
  eventId: string;
  settings: EventSettingsState;
  aiUsage: AIUsage | null | undefined;
}) {
  const { t } = useI18n();
  const { orgId, eventsError, refetchOrg } = useOrganizerSelectedEvent();
  const { isReadOnly } = useEventStatus(eventId);
  const { row, form, unread, reread, edit } = settings;
  const why = unread ?? (orgId ? null : eventsError);
  if (!row || !form) {
    if (!why) return <p className="text-sm text-muted">{t('common.loading')}</p>;
    return <ReadFailed message={why} onRetry={orgId ? reread : () => void refetchOrg()} />;
  }
  const ai = aiUsage !== undefined && (
    <AiSpendField
      value={form.aiSpendCapEur}
      usage={aiUsage}
      onChange={(aiSpendCapEur) => edit({ aiSpendCapEur })}
    />
  );
  return (
    <>
      <p className="mb-4 mt-1 text-sm text-muted">
        {t('organizer.events.slugReadOnly', { slug: row.slug })}
      </p>
      {why && <ReadFailed message={why} onRetry={reread} />}
      <div className="grid items-start gap-6 lg:grid-cols-[1fr_18rem]">
        <SettingsForm eventId={eventId} settings={settings} readOnly={isReadOnly} ai={ai} />
        <LogoField row={row} disabled={isReadOnly} onChanged={reread} />
      </div>
    </>
  );
}

/**
 * Every setting of the Event, in one place with one Save (ruling 1882): the name of an Event and its
 * "Edit" both lead to this page. `pageReady`: what stands above the section is drawn.
 */
export function EventSettings({
  eventId,
  status,
  pageReady,
  aiUsage,
  onSaved,
}: {
  eventId: string;
  status: string | undefined;
  pageReady: boolean;
  /** Undefined for a club with no AI key. */
  aiUsage: AIUsage | null | undefined;
  onSaved: () => void;
}) {
  const { t } = useI18n();
  const { orgId } = useOrganizerSelectedEvent();
  const { confirm, confirmDialog } = useConfirm();
  const settings = useEventSettings({ eventId, orgId, status, confirm, onSaved });
  const { confirmDialog: leaveDialog } = useLeaveGuard(settings.dirty, {
    t,
    navigate: useRouter().push,
  });
  const section = useScrollToSettings(pageReady && settings.row !== null);

  return (
    <section
      ref={section}
      id={SETTINGS_HASH.slice(1)}
      className="mb-8 scroll-mt-20 rounded-lg border border-border bg-surface p-5 shadow-sm"
    >
      <h2 className="font-display text-lg font-semibold text-foreground sm:text-xl">
        {t('organizer.eventHub.settings.title')}
      </h2>
      <SettingsBody eventId={eventId} settings={settings} aiUsage={aiUsage} />
      {confirmDialog}
      {leaveDialog}
    </section>
  );
}
