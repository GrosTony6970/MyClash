'use client';

import { useState } from 'react';
import { useI18n } from '@myclash/next-i18n/client';
import { apiRequest, failureMessage } from '@myclash/api-client';
import { getPublicApiUrl } from '@/lib/api-url';
import { EventLogoCard } from '../_components/EventLogoCard';
import type { EventRow } from './event-settings-form';

function useLogoRemoval(eventId: string, onRemoved: () => void) {
  const { t } = useI18n();
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function remove() {
    setRemoving(true);
    const path = `/api/v1/events/${eventId}`;
    const r = await apiRequest(getPublicApiUrl(), path, {
      method: 'PATCH',
      body: { logoUrl: null },
    });
    setRemoving(false);
    setError(r.ok ? null : failureMessage(r, t, t('organizer.events.saveError')));
    if (r.ok) onRemoved();
  }

  return { removing, error, remove };
}

/** The Event's logo. A picture goes up, or away, at once: it is not one of the fields "Save" sends. */
export function LogoField({
  row,
  disabled,
  onChanged,
}: {
  row: EventRow;
  disabled: boolean;
  onChanged: () => void;
}) {
  const { t } = useI18n();
  const { removing, error, remove } = useLogoRemoval(row.id, onChanged);

  return (
    <div className="grid gap-2">
      <EventLogoCard
        apiUrl={getPublicApiUrl()}
        eventId={row.id}
        label={t('organizer.eventHub.dashboard.logo')}
        logoUrl={row.logo_url}
        name={row.name}
        emptyLabel={t('organizer.events.logoEmpty')}
        uploadHint={t('organizer.events.uploadLogo')}
        replaceHint={t('organizer.events.logoReplace')}
        uploadingLabel={t('organizer.events.logoUploading')}
        tooLargeLabel={t('organizer.events.logoTooLarge')}
        wrongTypeLabel={t('organizer.events.logoWrongType')}
        failedLabel={t('organizer.events.logoUploadFailed')}
        onUploaded={onChanged}
        disabled={disabled}
      />
      {row.logo_url && (
        <button
          type="button"
          onClick={() => void remove()}
          disabled={disabled || removing}
          className="w-fit rounded-md px-3 py-1.5 text-xs font-semibold text-danger hover:bg-danger/10 disabled:opacity-50"
        >
          {t('organizer.events.logoRemove')}
        </button>
      )}
      {error && (
        <p role="alert" className="text-xs font-medium text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
