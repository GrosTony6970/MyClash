'use client';

import { useI18n, type Translator } from '@myclash/next-i18n/client';
import type { BlockWarning } from '@myclash/types';
import { displayName } from '@/lib/block-name';

/** Each warning in words, its key written whole so the i18n sweep sees it. */
function sentenceOf(warning: BlockWarning, t: Translator): string {
  const bar = displayName(warning.bar, t);
  const minutes = warning.overflowMinutes;
  switch (warning.code) {
    case 'too_short':
      return t('organizer.schedulePage.planner.warning.tooShort', { bar, minutes });
    case 'past_day_end':
      return t('organizer.schedulePage.planner.warning.pastDayEnd', {
        bar,
        end: warning.suggestedEndTime,
        count: warning.bouts ?? 0,
      });
    case 'pushed_past_day_end':
      return t('organizer.schedulePage.planner.warning.pushedPastDayEnd', {
        bar,
        end: warning.suggestedEndTime,
      });
    case 'day_not_in_event':
      return t('organizer.schedulePage.planner.warning.dayNotInEvent', { bar });
    case 'pool_round_overlaps':
      return t('organizer.schedulePage.planner.poolRoundOverlaps', { bar });
  }
}

/** What Generate has to say of the bars, one line each; nothing when there is nothing to say. */
export function GenerateWarnings({
  warnings,
  className,
}: {
  warnings: readonly BlockWarning[];
  className: string;
}) {
  const { t } = useI18n();
  if (warnings.length === 0) return null;
  return (
    <ul className={className}>
      {warnings.map((warning) => (
        <li key={`${warning.blockId}-${warning.code}`}>⚠ {sentenceOf(warning, t)}</li>
      ))}
    </ul>
  );
}
