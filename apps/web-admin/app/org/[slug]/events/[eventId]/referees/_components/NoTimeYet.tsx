'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useI18n } from '@myclash/next-i18n/client';

/**
 * How many units of the board have no time yet (UX U23): with none, the one checker cannot see that
 * somebody is in two places, and the board said nothing of it.
 */
export function NoTimeYet({ count }: { count: number }) {
  const { t } = useI18n();
  const { slug, eventId } = useParams<{ slug: string; eventId: string }>();
  if (count === 0) return null;
  return (
    <p className="text-sm text-foreground-secondary">
      {t('organizer.refereesPage.noTimeYet', { count })}{' '}
      <Link
        href={`/org/${slug}/events/${eventId}/schedule`}
        className="font-semibold text-accent hover:underline"
      >
        {t('organizer.refereesPage.openSchedule')}
      </Link>
    </p>
  );
}
