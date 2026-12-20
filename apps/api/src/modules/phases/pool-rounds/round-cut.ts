import { stepField, type StepField } from '@myclash/rules/results';
import type { PoolRound, PoolRoundTie, TournamentFormat } from '@myclash/types/tournament-format';
import type { RankingAfter } from '../../pool-standings/pool-rounds.service';

/**
 * Who goes where in `round` (S2 part 2, Task 11; part 3, Task 6): the cut after the round before,
 * read over the ranking after it (`stepField`): its Upper Pools (or all its Pools), and its Lower
 * Pools when that cut has levels. The way back is that of the levels the round before was drawn
 * with. Its order is the whole ranking, so two Fighters level across a row between them stay level;
 * a Fighter of an earlier round, cut before, is among those who keep their rank and do not go on,
 * with those withdrawn or disqualified (`out`). One reading for the draw and for the Pools page's
 * ties and agreement. `picks`: one per part read, in order.
 */
export function roundCut(
  after: RankingAfter,
  format: TournamentFormat,
  round: PoolRound,
  out: ReadonlySet<string>,
  picks?: ReadonlyArray<readonly string[]>,
  /** False: a tie never waits, it takes the order (the cut lines). */
  wait = true,
): StepField {
  const before = round - 1;
  const notInIt = after.rows.filter((row) => row.lastRound !== before).map((row) => row.entrantId);
  const cut = format.cuts[before - 1];
  return stepField({
    order: after.rows,
    commonOrder: after.commonRows,
    byPool: after.byPool,
    back: format.cuts[before - 2]?.tiers?.back ?? null,
    next: {
      goOn: cut?.goOn ?? null,
      by: cut?.by ?? 'overall',
      ...(cut?.tiers ? { lower: cut.tiers.lower } : {}),
    },
    out: new Set([...out, ...notInIt]),
    ...(picks === undefined ? {} : { picks }),
    ...(wait ? {} : { wait: false }),
  });
}

/** A tie that waits for a pick, in words: its Pool's name, and each entrant's name and club. */
export interface TieWords extends PoolRoundTie {
  poolName: string | null;
  /** In the order of `entrantIds`. */
  names: string[];
  /** In the order of `entrantIds`: the club's full name; null for a Fighter with none, and a team. */
  clubs: Array<string | null>;
}

/**
 * The ties that wait, as the Pools page names them: its Pool's name, its Fighters' names, its
 * places, and its line: the level it goes into and the part whose pick it is. Two Fighters of one
 * name are told apart by their clubs (slice S7); the Pools page does not read them.
 */
export function tieWords(after: RankingAfter, field: StepField): TieWords[] {
  const row = new Map(after.rows.map((r) => [r.entrantId, r]));
  const pool = new Map(after.byPool.map((p) => [p.poolId, p.poolName]));
  const waiting = field.waiting;
  if (waiting === null) return [];
  return waiting.ties.map((tie) => ({
    into: waiting.into,
    part: waiting.part,
    poolId: tie.poolId,
    poolName: tie.poolId === null ? null : (pool.get(tie.poolId) ?? null),
    places: tie.places,
    entrantIds: tie.entrantIds,
    names: tie.entrantIds.map((id) => row.get(id)?.displayName ?? ''),
    clubs: tie.entrantIds.map((id) => row.get(id)?.club?.name ?? null),
  }));
}
