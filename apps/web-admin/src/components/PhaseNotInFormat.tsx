'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useI18n } from '@myclash/next-i18n/client';
import type { PhaseType } from '@myclash/types/tournament-format';
import { NOT_IN_FORMAT_KEYS } from '@/lib/phase-not-in-format';

/**
 * A phase the Tournament's format does not run (S3): its sentence, and the Format tab where the
 * organiser adds it (ruling 66 lets her change a bracket's ending there before a bout starts). The
 * Pools, Bracket and Swiss pages show it in place of their own refusal.
 */
export function PhaseNotInFormat({
  phase,
  tournamentId,
}: {
  phase: PhaseType;
  tournamentId: string;
}) {
  const { t } = useI18n();
  const { slug, eventId } = useParams<{ slug: string; eventId: string }>();
  return (
    <p
      role="alert"
      className="rounded-md border border-warning/30 bg-warning/10 px-4 py-3 text-sm text-warning"
    >
      {t(NOT_IN_FORMAT_KEYS[phase])}{' '}
      <Link
        href={`/org/${slug}/events/${eventId}/tournaments/${tournamentId}/settings#format`}
        className="font-semibold underline"
      >
        {t('organizer.tournaments.formatCards.notInFormat.openFormat')}
      </Link>
    </p>
  );
}
