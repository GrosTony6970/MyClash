'use client';

import { useI18n } from '@myclash/next-i18n/client';
import type { Conflict } from './conflict-detection';

/**
 * The fighter banner: a side, then a person, booked in two places at once (rulings 1105, 1131),
 * one line each — "**Anna Roux** is in both _Pool 1 · Longsword Open_ and _Pool A · Team Cup_ at
 * 14:10". Red, and it never blocks: nothing refuses a save because of it.
 *
 * `unavailable`: the person list was refused and none ever loaded, so the side-key lines are all
 * there is. Said in its own line, or an empty banner would read as "nobody is in two places".
 * While the first read is out it is false, and the side-key lines show alone with no line.
 */
export function PersonConflictBanner({
  conflicts,
  unavailable,
  dayOf,
}: {
  conflicts: Conflict[];
  unavailable: boolean;
  /** The day of a line, in words; null on an Event of one day. */
  dayOf?: (conflict: Conflict) => string | null;
}) {
  const { t } = useI18n();
  if (conflicts.length === 0 && !unavailable) return null;
  return (
    <div className="bg-danger/10 border border-danger/30 rounded-xl px-4 py-3 mb-6 text-sm">
      {conflicts.length > 0 && (
        <p className="font-bold text-danger mb-1">
          {conflicts.length === 1
            ? t('organizer.schedulePage.grid.conflictCountSingular', { count: conflicts.length })
            : t('organizer.schedulePage.grid.conflictCountPlural', { count: conflicts.length })}
        </p>
      )}
      {unavailable && (
        <p className="text-xs text-danger mb-1">
          {t('organizer.schedulePage.grid.personCheckUnavailable')}
        </p>
      )}
      <ul className="list-disc list-inside text-danger space-y-0.5">
        {conflicts.map((c, i) => (
          <li key={i}>
            <strong>{c.personName}</strong> {t('organizer.schedulePage.grid.conflictSegIsInBoth')}{' '}
            <em>{c.matchA}</em> {t('organizer.schedulePage.grid.conflictSegAnd')}{' '}
            <em>{c.matchB}</em> {t('organizer.schedulePage.grid.conflictSegAt')} {c.time}
            {dayOf?.(c) && ` · ${dayOf(c)}`}
          </li>
        ))}
      </ul>
    </div>
  );
}
