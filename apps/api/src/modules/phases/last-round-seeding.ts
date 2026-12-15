import type { PoolRanking, RankedEntrant } from '@myclash/rules/results';
import type { RankingAfter } from '../pool-standings/pool-rounds.service';
import { isDrawn, phaseOfRound } from './pool-phases';

/**
 * What a bracket seeds from when its Tournament has Pools (S2 part 2; spec, calls 2 and 11): the
 * ranking after the format's LAST pool round (`rankingAfter(t, 'last')`). One round: round 1, as
 * before. Several: the bracket waits for the last one, and only its Fighters take a seat, whatever
 * the ranking card; a Fighter cut before it may rank above one of them under "score first".
 */

/** Whether the last round can seed: missing or not drawn is "not finished", as open Pools are. */
export function lastRoundGate(after: RankingAfter): 'ready' | 'no_pool_data' | 'not_finished' {
  const phase = phaseOfRound(after.phases, after.round);
  if (!phase || !isDrawn(phase)) return 'not_finished';
  if (after.byPool.length === 0) return 'no_pool_data';
  return after.byPool.every((pool) => pool.status === 'completed') ? 'ready' : 'not_finished';
}

/** The last round's Fighters, best first, ranked 1…n among them: the overall seeds' order. */
export function lastRoundSeeds(after: RankingAfter): RankedEntrant[] {
  return after.rows
    .filter((row) => row.lastRound === after.round)
    .map((row, i) => ({ rank: i + 1, entrantId: row.entrantId }));
}

/** Each Pool of the last round, its places 1…n in the order "By Pool place" reads (`byPool`). */
export function lastRoundPools(after: RankingAfter): PoolRanking[] {
  return after.byPool.map((pool) => ({
    poolId: pool.poolId,
    rows: pool.rows.map((row, i) => ({ rank: i + 1, entrantId: row.entrantId })),
  }));
}
