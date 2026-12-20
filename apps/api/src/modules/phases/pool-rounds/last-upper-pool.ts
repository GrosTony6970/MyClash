import { ConflictException } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { PoolTier } from '@myclash/types/tournament-format';
import { databaseFailed } from '../../../common/database-failed';
import { isDrawn, type PoolPhase } from '../pool-phases';

/**
 * The only Upper Pool of a drawn round goes with its round, never alone: refused 409
 * `last_upper_pool` while a Lower Pool stays. The step after takes the Upper Pools' Fighters: with
 * none, a bracket after "places only" waits for ever, and every other way back loses the Upper
 * Fighters in silence. A draw again gives them new Pools; the whole round may be deleted.
 *
 * The words cover both cases, with no read of the bouts: this Pool has no bout started (its own
 * lock, `assertPoolEditable`, refuses first), but a Lower one may. Then the round is not deleted
 * (`assertPoolPhaseEditable`), and only the organisation's owner draws it again, naming the bouts
 * fought it discards (`assertOwnerDiscards`).
 *
 * A round not drawn is not asked: its draw makes the Upper Pool it needs (`drawnLevels`).
 *
 * The race named: two Upper Pools deleted at once each read the other, and both go. No lock is
 * taken for it: both ways out above still work then.
 */
export async function assertNotLastUpperPool(
  db: SupabaseClient,
  phase: PoolPhase | undefined,
  poolId: string,
): Promise<void> {
  if (!phase || phase.round === 1 || !isDrawn(phase)) return;
  const { data, error } = await db.from('pools').select('id, tier').eq('phase_id', phase.id);
  if (error) throw databaseFailed('the read of pools', error);
  const pools = (data ?? []) as Array<{ id: string; tier: PoolTier | null }>;
  const upper = pools.filter((pool) => pool.tier === 'upper');
  const isTheOnlyUpper = upper.length === 1 && upper[0]!.id === poolId;
  if (!isTheOnlyUpper || !pools.some((pool) => pool.tier === 'lower')) return;
  throw new ConflictException({
    code: 'last_upper_pool',
    message:
      `This is the only Upper Pool of pool round ${phase.round}: draw the round again, or delete ` +
      'the whole round. Once a bout of the round has started, the round can no longer be deleted, ' +
      "and only the organisation's owner can draw it again: the results of its fought bouts are " +
      'then lost.',
  });
}
