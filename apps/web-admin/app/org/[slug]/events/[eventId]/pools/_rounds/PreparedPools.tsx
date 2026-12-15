'use client';

import { useI18n } from '@myclash/next-i18n/client';
import { formatTime } from '@myclash/time';
import type { PoolLine } from '@myclash/types/tournament-format';

/**
 * A round prepared and not drawn (S2 part 2, Task 16; spec "Pools page"): each Pool with the piste
 * and start of its first bout, on the Event's clock, and its seats "to be decided".
 */
export function PreparedPools({
  lines,
  timezone,
}: {
  lines: readonly PoolLine[];
  timezone: string | undefined;
}) {
  const { t, locale } = useI18n();
  return (
    <ul className="divide-y divide-border rounded-xl border border-border bg-surface">
      {lines.map((line) => (
        <li
          key={line.name}
          className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5 text-sm"
        >
          <span className="font-semibold text-foreground">{line.name}</span>
          {line.piste && <span className="text-foreground-secondary">{line.piste}</span>}
          {line.startsAt && (
            <span className="tabular-nums text-foreground-secondary">
              {formatTime(line.startsAt, locale, undefined, timezone)}
            </span>
          )}
          <span className="text-muted">
            {t('common.toBeDecided')} ×{line.seats}
          </span>
        </li>
      ))}
    </ul>
  );
}
