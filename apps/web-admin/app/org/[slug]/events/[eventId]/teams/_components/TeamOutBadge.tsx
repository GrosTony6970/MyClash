'use client';

import { useI18n } from '@myclash/next-i18n/client';
import { StatusBadge } from '@myclash/ui';
import type { TeamOutStatus } from '@myclash/types/team-out';

/** Literal keys: the i18n reverse sweep resolves a dotted string literal only. */
const WORD: Record<TeamOutStatus, string> = {
  withdrawn: 'organizer.teams.out.withdrawn',
  disqualified: 'organizer.teams.out.disqualified',
};

/**
 * The mark of a team out of its Tournament (rulings 1341, 1343; Call 93): web-admin's one look of
 * it, on the Teams table and the Pool standings. Nothing for a team still in.
 */
export function TeamOutBadge({ outStatus }: { outStatus: TeamOutStatus | null }) {
  const { t } = useI18n();
  if (outStatus === null) return null;
  return (
    <StatusBadge semantic="danger" size="sm">
      {t(WORD[outStatus])}
    </StatusBadge>
  );
}
