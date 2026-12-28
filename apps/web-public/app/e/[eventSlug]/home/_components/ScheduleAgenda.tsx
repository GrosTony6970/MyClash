import Link from 'next/link';
import { createTranslator, getMessages, type Locale } from '@myclash/i18n';
import { formatInZone, localeToBcp47 } from '@myclash/time';
import { accentClassFor } from '@myclash/ui';
import { CANCELLED_TEXT, CancelledBadge } from '@/components/workshops/session-cancelled';
import { groupByDay, type ScheduleEntry } from '../_lib/schedule-entries';

/**
 * Day-by-day agenda used by the public tournament-schedule and workshop-schedule
 * pages. Renders the same entry-row style the home schedule section used to.
 */
export function ScheduleAgenda({
  entries,
  tz,
  locale,
  emptyLabel,
}: {
  entries: ScheduleEntry[];
  tz: string;
  locale: Locale;
  /** Null when a read of the page failed: "not scheduled" would be a guess, and the page says it. */
  emptyLabel: string | null;
}) {
  const tag = localeToBcp47(locale);
  const t = createTranslator(getMessages(locale));
  const days = groupByDay(entries, tz);
  if (days.length === 0) {
    return emptyLabel && <p className="text-sm text-muted">{emptyLabel}</p>;
  }
  return (
    <div className="flex flex-col gap-4">
      {days.map((day) => (
        <div key={day.dayKey}>
          <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted">
            {formatInZone(
              day.repStart,
              tz,
              { weekday: 'long', day: 'numeric', month: 'long' },
              tag,
            )}
          </p>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {day.entries.map((entry) => (
              <Link
                key={entry.id}
                href={entry.href}
                className="group relative flex items-center gap-3 overflow-hidden rounded-xl border border-border bg-surface p-3 pl-4 shadow-sm transition-colors hover:border-accent focus:outline-none focus:ring-2 focus:ring-accent/40"
              >
                <span
                  aria-hidden="true"
                  className={`absolute left-0 top-0 h-full w-1 ${accentClassFor(entry.color)}`}
                />
                <div className={`min-w-0 flex-1 ${entry.cancelled ? CANCELLED_TEXT : ''}`}>
                  <p
                    className={`font-mono text-xs font-semibold ${entry.cancelled ? '' : 'text-foreground-secondary'}`}
                  >
                    {formatInZone(entry.startsAt, tz, { hour: '2-digit', minute: '2-digit' }, tag)}
                    {entry.endsAt &&
                      `–${formatInZone(entry.endsAt, tz, { hour: '2-digit', minute: '2-digit' }, tag)}`}
                  </p>
                  <p
                    className={`truncate font-display text-sm font-semibold ${entry.cancelled ? '' : 'text-foreground'}`}
                  >
                    {entry.title}
                  </p>
                  {entry.subtitle && (
                    <p className="truncate text-xs text-muted">{entry.subtitle}</p>
                  )}
                </div>
                {entry.cancelled && <CancelledBadge t={t} />}
                <span className="shrink-0 font-semibold text-accent group-hover:text-accent-hover">
                  →
                </span>
              </Link>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
