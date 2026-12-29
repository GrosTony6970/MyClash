'use client';

import { useEffect, useState } from 'react';
import type { ImportPreviewResponse } from '@myclash/types';
import { useI18n } from '@myclash/next-i18n/client';
import { apiRequest, failureMessage } from '@myclash/api-client';
import { getPublicApiUrl } from '@/lib/api-url';

interface ListedTournament {
  id: string;
  name: string;
  entrant_kind?: string | null;
}

/**
 * Which Tournament the people of the file enter (UX U21). A file with a Tournament column says it row
 * by row, and nothing is asked; else one choice for the whole file, "none" until it is made. A team
 * Tournament is not offered: its entrants are teams.
 */
export function EnterChoice({
  eventId,
  preview,
  value,
  onChange,
}: {
  eventId: string;
  preview: ImportPreviewResponse;
  value: string;
  onChange: (tournamentId: string) => void;
}) {
  const { t } = useI18n();
  if (preview.namesTournaments) {
    return (
      <div className="rounded-lg border border-border bg-surface p-3 text-sm">
        <p className="text-foreground">{t('organizer.personsImport.enterByColumn')}</p>
        {preview.unknownTournaments.length > 0 && (
          <p role="alert" className="mt-1 font-medium text-warning">
            {t('organizer.personsImport.enterUnknown', {
              names: preview.unknownTournaments.join(', '),
            })}
          </p>
        )}
      </div>
    );
  }
  return <OneForAll eventId={eventId} value={value} onChange={onChange} />;
}

function OneForAll({
  eventId,
  value,
  onChange,
}: {
  eventId: string;
  value: string;
  onChange: (tournamentId: string) => void;
}) {
  const { t } = useI18n();
  const [tournaments, setTournaments] = useState<ListedTournament[]>([]);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const path = `/api/v1/events/${eventId}/tournaments`;
    void apiRequest<ListedTournament[]>(getPublicApiUrl(), path, {
      signal: controller.signal,
    }).then((r) => {
      if (r.ok) setTournaments(r.data.filter((one) => one.entrant_kind !== 'team'));
      setError(r.ok ? null : failureMessage(r, t, t('organizer.tournaments.loadError')));
    });
    return () => controller.abort();
  }, [eventId, t]);

  if (error) return <p className="text-sm text-danger">{error}</p>;
  if (tournaments.length === 0) return null;
  return (
    <label className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-surface p-3 text-sm font-medium text-foreground">
      {t('organizer.personsImport.enterLabel')}
      <select
        value={value}
        data-testid="import-tournament"
        onChange={(event) => onChange(event.target.value)}
        className="rounded-md border border-border bg-surface px-3 py-1.5 text-sm"
      >
        <option value="">{t('organizer.personsImport.enterNone')}</option>
        {tournaments.map((one) => (
          <option key={one.id} value={one.id}>
            {one.name}
          </option>
        ))}
      </select>
    </label>
  );
}
