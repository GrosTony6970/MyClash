'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useI18n } from '@myclash/next-i18n/client';

/**
 * No Pools: what is missing first (UX U26). With no Tournament, or nobody in it, the page still said
 * "Configure and click Generate".
 */
export function EmptyPools({
  hasTournament,
  nobody,
  team,
}: {
  hasTournament: boolean;
  /** The Tournament has no entrant, by a read that answered. */
  nobody: boolean;
  team: boolean;
}) {
  const { t } = useI18n();
  const { slug, eventId } = useParams<{ slug: string; eventId: string }>();
  const missing = !hasTournament
    ? (['tournaments', 'organizer.pools.empty.noTournament'] as const)
    : nobody && team
      ? (['teams', 'organizer.pools.empty.noTeam'] as const)
      : nobody
        ? (['persons', 'organizer.pools.empty.nobody'] as const)
        : null;
  return (
    <div className="text-center py-16 border-2 border-dashed border-border rounded-xl">
      <p className="text-muted text-sm">
        {t(missing ? missing[1] : 'organizer.pools.page.emptyPools')}
      </p>
      {missing && (
        <Link
          href={`/org/${slug}/events/${eventId}/${missing[0]}`}
          className="mt-3 inline-block text-sm font-semibold text-accent hover:underline"
        >
          {t(`organizer.pools.empty.open.${missing[0]}`)}
        </Link>
      )}
    </div>
  );
}
