import type { SupabaseClient } from '@supabase/supabase-js';
import { databaseFailed } from '../../common/database-failed';
import { READ_PAGE } from '../../common/postgrest-in-list';
import { PageReadFailed, readEveryRowById } from '../../common/read-every-row-by-id';

/** One pool round of a Tournament, as Suggest sizes its bar. */
export interface PoolRoundCount {
  round: number;
  /**
   * Bouts per Pool, by the Pools' sort order: the estimate models strict one-Pool-per-piste
   * placement, so a round's bar lasts as long as its busiest piste.
   */
  perPoolCounts: number[];
}

/**
 * The bouts of each pool round's Pools (S2 part 2): one Pools bar per round that has Pools,
 * sized on its own Pools (decision 15). A round with no bout has no bar. A failed read throws:
 * read as "no bout", Suggest would leave a round with no bar.
 */
export async function poolRoundCounts(
  db: SupabaseClient,
  poolPhases: ReadonlyArray<{ id: string; round: number | null }>,
): Promise<PoolRoundCount[]> {
  if (poolPhases.length === 0) return [];
  const roundOfPhase = new Map(poolPhases.map((phase) => [phase.id, phase.round ?? 1]));
  const { data: poolsData, error: poolsError } = await db
    .from('pools')
    // sort_order lives HERE. `matches.pool_sort_order` does not exist, so a per-pool query on it
    // 400'd and every pool count read as zero.
    .select('id, phase_id, sort_order')
    .in('phase_id', [...roundOfPhase.keys()]);
  if (poolsError) throw databaseFailed('the read of pools', poolsError);
  const pools = (poolsData ?? []) as Array<{
    id: string;
    phase_id: string;
    sort_order: number | null;
  }>;
  if (pools.length === 0) return [];
  const bouts = new Map<string, number>();
  for (const row of await boutsOf(
    db,
    pools.map((pool) => pool.id),
  )) {
    if (row.pool_id) bouts.set(row.pool_id, (bouts.get(row.pool_id) ?? 0) + 1);
  }
  const byRound = new Map<number, Array<{ count: number; sortOrder: number }>>();
  for (const pool of pools) {
    const count = bouts.get(pool.id) ?? 0;
    if (count === 0) continue;
    const round = roundOfPhase.get(pool.phase_id) ?? 1;
    byRound.set(round, [...(byRound.get(round) ?? []), { count, sortOrder: pool.sort_order ?? 0 }]);
  }
  return [...byRound]
    .sort(([a], [b]) => a - b)
    .map(([round, list]) => ({
      round,
      perPoolCounts: list.sort((a, b) => a.sortOrder - b.sortOrder).map((pool) => pool.count),
    }));
}

/** Every bout of these Pools, page by page (`READ_PAGE`): a big Tournament has more than one page. */
async function boutsOf(
  db: SupabaseClient,
  poolIds: readonly string[],
): Promise<Array<{ id: string; pool_id: string | null }>> {
  try {
    const { rows } = await readEveryRowById<{ id: string; pool_id: string | null }>((after) => {
      const query = db
        .from('matches')
        .select('id, pool_id')
        .in('pool_id', [...poolIds])
        .order('id', { ascending: true });
      return (after === undefined ? query : query.gt('id', after)).limit(READ_PAGE);
    });
    return rows;
  } catch (err) {
    if (err instanceof PageReadFailed) throw databaseFailed('a paged read of matches', err);
    throw err;
  }
}
