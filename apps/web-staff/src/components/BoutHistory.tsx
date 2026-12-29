'use client';

import { useI18n } from '@myclash/next-i18n/client';
import { MatchTimeline, type UnifiedEvent } from '@myclash/ui';

/** The bout's list as the pad draws it: hits, cards and protests, newest first. */
export function BoutHistory({
  events,
  redColour,
  blueColour,
  className,
}: {
  events: UnifiedEvent[];
  redColour: string | null;
  blueColour: string | null;
  className?: string;
}) {
  const { t } = useI18n();
  return (
    <MatchTimeline
      events={events}
      identity="pad" // Asked only when armed: the pad gets no movement (ruling 1805).
      armed={false}
      ariaLabel={t('scoring.lice.eventsHeader')}
      redColour={redColour}
      blueColour={blueColour}
      className={className}
      t={t}
    />
  );
}
