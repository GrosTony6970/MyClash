import type { PoolTier } from '@myclash/types/tournament-format';

type Translate = (key: string, values?: Record<string, string | number>) => string;

/**
 * A Pool's name as a list of several pool rounds shows it (S2 part 2, Task 18): "Pool 5 · Round 2".
 * The Pools are numbered on across the rounds (round 2 starts at Pool 5 after Pools 1 to 4), so a
 * Pool of round 1 needs no tag. A Pool of a round with levels says its level too (S2 part 3):
 * "Pool 7 · Round 2 · Lower". The ONE wording, for the print pack, the schedule and the referee
 * screens.
 */
export function poolWithRound(
  name: string,
  round: number | null | undefined,
  t: Translate,
  tier?: PoolTier | null,
): string {
  if (!round || round <= 1) return name;
  if (!tier) return t('organizer.pools.rounds.poolInRound', { pool: name, round });
  const level = t(tier === 'upper' ? 'common.poolTier.upper' : 'common.poolTier.lower');
  return t('organizer.pools.rounds.poolInRoundTier', { pool: name, round, tier: level });
}
