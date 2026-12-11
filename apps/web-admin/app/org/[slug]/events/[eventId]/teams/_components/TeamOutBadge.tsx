'use client';

import { useI18n } from '@myclash/next-i18n/client';
import { StatusBadge } from '@myclash/ui';
import { teamOutStatusOf, type TeamOutStatus } from '@myclash/types/team-out';

/**
 * The two words of ruling 1341: web-admin's one map of them, for this badge and the Take out
 * dialog. Literal keys: the i18n reverse sweep resolves a dotted string literal only.
 */
export const TEAM_OUT_WORD: Record<TeamOutStatus, string> = {
  withdrawn: 'organizer.teams.out.withdrawn',
  disqualified: 'organizer.teams.out.disqualified',
};

/**
 * The mark of a team out of its Tournament (rulings 1341, 1343; Call 93): web-admin's one look of
 * it, on the Teams table and the Pool standings. Nothing for a team still in. The field is read
 * through `teamOutStatusOf`: an answer with no `outStatus` (an API older than the page) or a word
 * this page does not know draws no badge, never a crash.
 */
export function TeamOutBadge({ outStatus }: { outStatus: TeamOutStatus | null | undefined }) {
  const { t } = useI18n();
  const status = teamOutStatusOf(outStatus);
  if (status === null) return null;
  return (
    <StatusBadge semantic="danger" size="sm">
      {t(TEAM_OUT_WORD[status])}
    </StatusBadge>
  );
}
