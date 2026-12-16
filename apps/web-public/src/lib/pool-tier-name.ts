import type { PoolTier } from '@myclash/types/tournament-format';

type Translate = (key: string, values?: Record<string, string | number>) => string;

/**
 * A Pool's name on the public pages, with its level in a round with levels (S2 part 3): "Pool 7 ·
 * Lower". The round is the heading above the Pool, so it is not repeated. A Pool with no level
 * keeps its name. The ONE wording, for the Pool list, the bouts list, the standings by Pool and a
 * Fighter's schedule.
 */
export function poolNameWithTier(
  name: string,
  tier: PoolTier | null | undefined,
  t: Translate,
): string {
  if (!tier) return name;
  const level = t(tier === 'upper' ? 'common.poolTier.upper' : 'common.poolTier.lower');
  return t('common.poolTier.named', { pool: name, tier: level });
}
