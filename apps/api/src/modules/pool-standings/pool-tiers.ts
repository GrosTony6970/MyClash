import type { SupabaseClient } from '@supabase/supabase-js';
import type { PoolTier } from '@myclash/types/tournament-format';
import { sideKey } from '@myclash/types/side-key';
import { READ_PAGE } from '../../common/postgrest-in-list';
import { readEveryRowById } from '../../common/read-every-row-by-id';
import { orRefused } from '../phases/entrant-reads';

/** A seat as the read gives it. */
type SeatRow = Record<string, unknown>;
interface Seat {
  registration_id: string | null;
  team_id: string | null;
  pools: { tier: PoolTier; phase_id: string };
}

/**
 * Each seat's level in the rounds with levels (S2 part 3, Task 5; `pools.tier`, 0320), by round
 * (its phase) then entrant, keyed by side key: a Fighter's Registration or a team (slice 6 part 2).
 * What the ranking over the rounds reads to place Upper above Lower (`RoundTable.tierOf`). Paged by
 * the seat's own id, so a big Tournament is read whole.
 */
export async function tiersOfRounds(
  db: SupabaseClient,
  phaseIds: readonly string[],
): Promise<Map<string, Map<string, PoolTier>>> {
  const tiers = new Map<string, Map<string, PoolTier>>();
  if (phaseIds.length === 0) return tiers;
  const { rows } = await orRefused(
    readEveryRowById<SeatRow>((after) => {
      const query = db
        .from('pool_members')
        .select('id, registration_id, team_id, pools!inner(tier, phase_id)')
        .in('pools.phase_id', [...phaseIds])
        .not('pools.tier', 'is', null)
        .order('id', { ascending: true });
      return (after === undefined ? query : query.gt('id', after)).limit(READ_PAGE);
    }),
  );
  for (const row of rows as unknown as Seat[]) {
    const entrant = sideKey(row.registration_id, row.team_id);
    if (entrant === null) continue;
    const ofRound = tiers.get(row.pools.phase_id) ?? new Map<string, PoolTier>();
    ofRound.set(entrant, row.pools.tier);
    tiers.set(row.pools.phase_id, ofRound);
  }
  return tiers;
}
