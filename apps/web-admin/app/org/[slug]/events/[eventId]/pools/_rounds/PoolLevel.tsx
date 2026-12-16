'use client';

import { useI18n } from '@myclash/next-i18n/client';
import type { PoolTier } from '@myclash/types/tournament-format';

/** "Upper level" or "Lower level" under a drawn Pool's name (S2 part 3); nothing with no level. */
export function PoolLevel({ tier }: { tier?: PoolTier | null }) {
  const { t } = useI18n();
  if (!tier) return null;
  return (
    <span className="text-xs font-semibold text-foreground-secondary">
      {t(
        tier === 'upper' ? 'organizer.pools.rounds.tierUpper' : 'organizer.pools.rounds.tierLower',
      )}
    </span>
  );
}
