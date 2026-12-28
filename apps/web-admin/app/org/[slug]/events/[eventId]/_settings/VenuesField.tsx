'use client';

import { useI18n } from '@myclash/next-i18n/client';
import { ReadFailed } from '@/components/ReadFailed';
import type { ClubVenue, EventVenues } from './useEventVenues';

function Badge({ tone, text }: { tone: string; text: string }) {
  return (
    <span className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${tone}`}>
      {text}
    </span>
  );
}

function VenueTick({
  venue,
  checked,
  onToggle,
}: {
  venue: ClubVenue;
  checked: boolean;
  onToggle: () => void;
}) {
  const { t } = useI18n();
  return (
    <label className="flex items-center gap-2 rounded-md border border-border px-3 py-2 text-sm">
      <input type="checkbox" checked={checked} onChange={onToggle} />
      <span className="min-w-0 flex-1 truncate">{venue.name}</span>
      {venue.hosts_tournament && (
        <Badge tone="bg-info/10 text-info" text={t('organizer.venues.tournamentBadge')} />
      )}
      {venue.hosts_workshop && (
        <Badge tone="bg-success/10 text-success" text={t('organizer.venues.workshopBadge')} />
      )}
    </label>
  );
}

/** The venues the Event is spread on. Nothing for a club with no venue. */
export function VenuesField({ venues }: { venues: EventVenues }) {
  const { t } = useI18n();
  const { club, ticked, unread, toggle, retry } = venues;
  if (!unread && club?.length === 0) return null;
  return (
    <fieldset className="grid gap-1 sm:col-span-2">
      <legend className="text-sm font-semibold text-foreground-secondary">
        {t('organizer.events.venuesSection')}
      </legend>
      <p className="text-xs text-muted">{t('organizer.events.venuesHelp')}</p>
      {unread && <ReadFailed message={t('organizer.events.venuesUnread')} onRetry={retry} />}
      {!unread && !ticked && <p className="text-xs text-muted">{t('common.loading')}</p>}
      {!unread && ticked && (
        <div className="grid gap-1.5 sm:grid-cols-2">
          {club?.map((venue) => (
            <VenueTick
              key={venue.id}
              venue={venue}
              checked={ticked.includes(venue.id)}
              onToggle={() => toggle(venue.id)}
            />
          ))}
        </div>
      )}
    </fieldset>
  );
}
