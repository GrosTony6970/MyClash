'use client';

import { useI18n, type Translator } from '@myclash/next-i18n/client';
import type { PartOver } from '@myclash/types';
import { displayName } from '@/lib/block-name';

function duration(minutes: number, t: Translator): string {
  const hours = Math.floor(minutes / 60);
  const rest = String(minutes % 60);
  return hours === 0
    ? t('organizer.schedulePage.planner.over.minutes', { minutes: rest })
    : t('organizer.schedulePage.planner.over.hours', { hours, minutes: rest.padStart(2, '0') });
}

/**
 * What the Event's days cannot hold, after a Suggest: how much time is missing, then each part left
 * out of the programme and each bar cut short. Nothing when all of it fits.
 */
export function SuggestOver({ over }: { over: PartOver[] }) {
  const { t } = useI18n();
  if (over.length === 0) return null;
  const total = over.reduce((sum, part) => sum + part.minutes, 0);
  return (
    <div
      role="status"
      className="bg-warning/10 border border-warning/30 text-warning rounded-lg px-4 py-3 text-sm mb-4"
    >
      <p className="font-semibold">
        {t('organizer.schedulePage.planner.over.title', { time: duration(total, t) })}
      </p>
      <ul className="mt-1 space-y-0.5">
        {over.map((part) => {
          const values = {
            part: displayName({ ...part, blockType: 'competition', label: null }, t),
            time: duration(part.minutes, t),
          };
          return (
            <li key={[part.competitionId, part.competitionPhase, part.competitionRound].join()}>
              {part.leftOut
                ? t('organizer.schedulePage.planner.over.leftOut', values)
                : t('organizer.schedulePage.planner.over.cutShort', values)}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
