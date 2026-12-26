'use client';

import Link from 'next/link';
import { formatInZone } from '@myclash/time';
import { useI18n } from '@myclash/next-i18n/client';
import { CommitmentCard } from './CommitmentCard';
import { useMyEvents, useUpcoming } from './hooks';
import { ReadFailed } from './ReadFailed';
import type { UpcomingItem } from './types';

function Eyebrow({ children }: { children: React.ReactNode }) {
  return (
    <p className="mb-2 mt-1 text-[11px] font-bold uppercase tracking-wide text-muted">{children}</p>
  );
}

/**
 * The "Next up" heading over her items. A failed read is said, with Try again (ruling 1138). When
 * an Event of hers could not be read, one line under the heading says so (ruling 1143). The line
 * and the heading show even when the Events that were read hold no item.
 */
function NextUp({
  failed,
  partial,
  retry,
  children,
}: {
  failed: boolean;
  partial: boolean;
  retry: () => void;
  children: React.ReactNode;
}) {
  const { t } = useI18n();
  if (!failed && !partial && !children) return null;
  return (
    <div className="mt-3">
      <Eyebrow>{t('publicApp.me.hub.nextUp')}</Eyebrow>
      {failed && <ReadFailed title={t('publicApp.mySchedule.loadFailedTitle')} onRetry={retry} />}
      {partial && (
        <p className="mb-2 text-xs text-foreground-secondary">
          {t('publicApp.me.hub.nextUpPartial')}
        </p>
      )}
      {children}
    </div>
  );
}

/**
 * "Today" glance at the top of the personal dashboard: a prominent Enable-alerts
 * prompt, the cross-event "Next up" commitments, and the user's events. Renders
 * above the existing stats / claimable / linked-profile sections.
 */
export function DashboardToday() {
  const { t, locale } = useI18n();
  const tag = locale === 'fr' ? 'fr-FR' : 'en-GB';
  const { items, partial, failed, retry } = useUpcoming(3);
  const { events } = useMyEvents();

  const fmt = (i: UpcomingItem, parts: Intl.DateTimeFormatOptions) =>
    formatInZone(i.scheduledAt, i.eventTimezone ?? 'Europe/Paris', parts, tag);
  /** Her next Event can be months away: a weekday alone does not say which one. */
  const dayOf = (i: UpcomingItem) => fmt(i, { day: 'numeric', month: 'short' });
  // A whole Pool's duty has no bout, so no code.
  const dutyOf = (i: UpcomingItem) =>
    [t('publicApp.me.schedule.referee'), i.roundCode || i.poolName].filter(Boolean).join(' · ');

  return (
    <div className="flex flex-col gap-1">
      <Link
        href="/me/notifications"
        className="flex items-start gap-3 rounded-xl border border-accent/30 bg-accent/5 p-3.5"
      >
        <span className="mt-0.5 text-accent">
          <svg
            viewBox="0 0 24 24"
            className="h-5 w-5"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.8}
          >
            <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
            <path d="M13.7 21a2 2 0 0 1-3.4 0" />
          </svg>
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-bold text-foreground">
            {t('publicApp.me.enableAlerts.title')}
          </span>
          <span className="mt-0.5 block text-xs text-foreground-secondary">
            {t('publicApp.me.enableAlerts.body')}
          </span>
        </span>
        <span className="shrink-0 self-center rounded-lg bg-accent px-3 py-1.5 text-xs font-bold text-accent-foreground">
          {t('publicApp.me.enableAlerts.action')}
        </span>
      </Link>

      <NextUp failed={failed} partial={partial} retry={retry}>
        {items && items.length > 0 && (
          <div className="flex flex-col gap-2">
            {items.map((i) => (
              <CommitmentCard
                key={[i.eventId, i.matchId || i.poolName, i.role, i.scheduledAt].join()}
                kind={i.kind}
                timeLabel={fmt(i, { weekday: 'short', hour: '2-digit', minute: '2-digit' })}
                place={i.liceName ?? i.poolName}
                title={
                  i.kind === 'fight'
                    ? `${t('publicApp.me.schedule.vs')} ${i.opponentName ?? t('publicApp.me.schedule.tbd')}`
                    : dutyOf(i)
                }
                meta={[dayOf(i), i.eventName, i.tournamentName, i.teamName]
                  .filter(Boolean)
                  .join(' · ')}
                side={i.isRed === false ? 'blue' : 'red'}
                href={`/me/events/${i.eventSlug}/schedule`}
                refLabel={t('publicApp.me.events.roleReferee')}
              />
            ))}
          </div>
        )}
      </NextUp>

      {events && events.length > 0 && (
        <div className="mt-4">
          <Eyebrow>{t('publicApp.me.events.title')}</Eyebrow>
          <div className="flex flex-col gap-2">
            {events.map((e) => (
              <Link
                key={e.event.id}
                href={`/me/events/${e.event.slug}`}
                className="flex items-center gap-3 rounded-xl border border-border bg-surface p-3.5 transition-colors hover:border-accent"
              >
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-accent/10 text-accent">
                  <svg
                    viewBox="0 0 24 24"
                    className="h-5 w-5"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={1.8}
                  >
                    <path d="M3 7h18v13H3z" />
                    <path d="M16 3v4M8 3v4M3 11h18" />
                  </svg>
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-bold">{e.event.name}</span>
                  <span className="mt-0.5 flex flex-wrap gap-1.5">
                    {e.roles.isCompetitor && (
                      <span className="rounded-full bg-accent/15 px-2 py-0.5 text-[11px] font-bold text-accent">
                        {t('publicApp.me.events.roleCompetitor')}
                      </span>
                    )}
                    {e.roles.isReferee && (
                      <span className="rounded-full bg-warning/15 px-2 py-0.5 text-[11px] font-bold text-warning">
                        {t('publicApp.me.events.roleReferee')}
                      </span>
                    )}
                    {e.roles.isInstructor && (
                      <span className="rounded-full bg-instructor/15 px-2 py-0.5 text-[11px] font-bold text-instructor">
                        {t('publicApp.me.events.roleInstructor')}
                      </span>
                    )}
                  </span>
                </span>
                <svg
                  viewBox="0 0 24 24"
                  className="h-5 w-5 shrink-0 text-muted"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={2}
                >
                  <path d="M9 6l6 6-6 6" />
                </svg>
              </Link>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
