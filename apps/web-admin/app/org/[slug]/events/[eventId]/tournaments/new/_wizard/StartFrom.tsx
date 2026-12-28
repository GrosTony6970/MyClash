'use client';

import { useEffect, useState } from 'react';
import { useI18n } from '@myclash/next-i18n/client';
import { apiRequest } from '@myclash/api-client';
import { ReadFailed } from '@/components/ReadFailed';
import { getPublicApiUrl } from '@/lib/api-url';

/** A Tournament of the club, as `GET /events/:id/tournament-sources` lists it. */
interface Source {
  id: string;
  name: string;
  eventId: string;
  eventName: string;
}

/** The club's Tournaments, this Event's first. Null until they are read. */
function useSources(eventId: string) {
  const [sources, setSources] = useState<Source[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const path = `/api/v1/events/${eventId}/tournament-sources`;
    void apiRequest<Source[]>(getPublicApiUrl(), path, { signal: controller.signal }).then((r) => {
      if (controller.signal.aborted) return;
      if (r.ok) setSources(r.data);
      setFailed(!r.ok);
    });
    return () => controller.abort();
  }, [eventId, attempt]);
  return { sources, failed, retry: () => setAttempt((n) => n + 1) };
}

/** The Events of the list, in its order, each with its Tournaments. */
function byEvent(sources: Source[]): Array<[string, Source[]]> {
  const events = new Map<string, Source[]>();
  for (const source of sources)
    events.set(source.eventId, [...(events.get(source.eventId) ?? []), source]);
  return [...events];
}

/**
 * "Start from another Tournament" (ruling 1886): its settings fill the new one. Nothing for a club that
 * has no Tournament yet.
 */
export function StartFrom({
  eventId,
  value,
  onPick,
}: {
  eventId: string;
  /** The Tournament picked, or null for none. */
  value: string | null;
  onPick: (id: string | null) => void;
}) {
  const { t } = useI18n();
  const { sources, failed, retry } = useSources(eventId);
  if (failed)
    return <ReadFailed message={t('organizer.tournaments.startFrom.unread')} onRetry={retry} />;
  if (!sources || sources.length === 0) return null;
  const picked = sources.find((source) => source.id === value);
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-foreground-secondary">
        {t('organizer.tournaments.startFrom.label')}
      </span>
      <select
        data-testid="start-from"
        value={value ?? ''}
        onChange={(e) => onPick(e.target.value || null)}
        className="w-full rounded-md border border-border bg-surface px-3 py-2 text-sm"
      >
        <option value="">{t('organizer.tournaments.startFrom.nothing')}</option>
        {byEvent(sources).map(([id, list]) => (
          <optgroup key={id} label={list[0]!.eventName}>
            {list.map((source) => (
              <option key={source.id} value={source.id}>
                {source.name}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      <span className="mt-1 block text-xs text-muted">
        {picked
          ? t('organizer.tournaments.startFrom.copied', { name: picked.name })
          : t('organizer.tournaments.startFrom.help')}
      </span>
    </label>
  );
}
