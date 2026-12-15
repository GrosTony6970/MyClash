import { whoGoesOn, type GoOn } from '@myclash/rules/results';
import type { PoolRound, TournamentFormat } from '@myclash/types/tournament-format';
import type { RankingAfter } from '../../pool-standings/pool-rounds.service';

/**
 * Who goes on to `round` (S2 part 2, Task 11): the cut after the round before, read over the
 * ranking after it (`whoGoesOn`). Its order is the whole ranking, so two Fighters level across a
 * row between them stay level; a Fighter of an earlier round, cut before, is among those who keep
 * their rank and do not go on, with those withdrawn or disqualified (`out`). One reading for the
 * draw and for the Pools page's tie and agreement.
 */
export function roundCut(
  after: RankingAfter,
  format: TournamentFormat,
  round: PoolRound,
  out: ReadonlySet<string>,
  pick?: readonly string[],
): GoOn {
  const before = round - 1;
  const notInIt = after.rows.filter((row) => row.lastRound !== before).map((row) => row.entrantId);
  return whoGoesOn({
    order: after.rows,
    byPool: after.byPool,
    cut: format.cuts[before - 1] ?? { goOn: null, by: 'overall', tiers: null },
    out: new Set([...out, ...notInIt]),
    ...(pick === undefined ? {} : { pick }),
  });
}

/** A tie as the Pools page names it: its Pool's name, its Fighters' names, its places. */
export function tieWords(after: RankingAfter, cut: GoOn) {
  const name = new Map(after.rows.map((row) => [row.entrantId, row.displayName]));
  const pool = new Map(after.byPool.map((p) => [p.poolId, p.poolName]));
  return cut.ties.map((tie) => ({
    poolId: tie.poolId,
    poolName: tie.poolId === null ? null : (pool.get(tie.poolId) ?? null),
    places: tie.places,
    entrantIds: tie.entrantIds,
    names: tie.entrantIds.map((id) => name.get(id) ?? ''),
  }));
}
