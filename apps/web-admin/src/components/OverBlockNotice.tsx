'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useI18n } from '@myclash/next-i18n/client';

/** What a draw answers beside its bouts (S4, ruling 76): the minutes over its block, or nothing. */
export type OverBlock = { minutes: number } | null | undefined;

/**
 * The warning at the draw (ruling 76): the bouts just drawn need more time than their programme
 * block. A note, with the way to the programme: nothing was refused, nothing moved. The one
 * component of the Pools, Bracket and Swiss pages, all under an Event's route. Nothing when they
 * fit or there is no block.
 */
export function OverBlockNotice({ overBlock }: { overBlock: OverBlock }) {
  const { t } = useI18n();
  const { slug, eventId } = useParams<{ slug: string; eventId: string }>();
  if (!overBlock) return null;
  return (
    <p
      role="status"
      className="mb-4 rounded-lg border border-warning/30 bg-warning/10 px-4 py-2.5 text-sm text-warning"
    >
      {t('organizer.schedulePage.overBlock.line', { min: overBlock.minutes })}{' '}
      <Link href={`/org/${slug}/events/${eventId}/schedule`} className="font-semibold underline">
        {t('organizer.schedulePage.overBlock.link')}
      </Link>
    </p>
  );
}
