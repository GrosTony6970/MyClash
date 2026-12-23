/**
 * The ranking after the last pool round (`PoolRoundsService.rankingAfter(t, 'last')`), as the
 * bracket's fill and read ask it, for a Tournament of ONE round: the double the hand-built
 * `PhasesService` of the tests is given in the rounds service's place.
 */
import { vi } from 'vitest';
import { DEFAULT_FORMAT } from '@myclash/types/tournament-format';
import type { RankingAfter } from '../pool-standings/pool-rounds.service';

/** One Pool of round 1: its id, its Fighters (or teams) best first, and whether it is done. */
export interface AfterPool {
  poolId: string;
  ids: readonly string[];
  status?: 'in_progress' | 'completed';
}

const row = (entrantId: string, rank: number) => ({
  rank,
  entrantId,
  displayName: entrantId,
  club: null,
  status: 'completed' as const,
  stats: {},
  decidingTiebreak: null,
  kind: 'individual' as const,
  colour: null,
  logoUrl: null,
  outStatus: null,
  lastRound: 1,
  levelWithAbove: false,
});

/** Round 1 of one: `overall` best first, each Pool best first. No Pool: "no pool data". */
export function oneRoundAfter(
  overall: readonly string[],
  pools: readonly AfterPool[],
): RankingAfter {
  const byPool = pools.map((pool, k) => ({
    poolId: pool.poolId,
    poolName: `Pool ${k + 1}`,
    round: 1 as const,
    status: pool.status ?? ('completed' as const),
    started: true,
    rows: pool.ids.map((id, i) => row(id, i + 1)),
  }));
  const rows = overall.map((id, i) => row(id, i + 1));
  return {
    format: DEFAULT_FORMAT,
    phases: [{ id: 'pool-phase', round: 1, drawnAt: null, config: {} }],
    round: 1,
    rows,
    // One round, no levels: one table is the ranking itself.
    commonRows: rows,
    byPool,
    roundOver: byPool.length > 0 && byPool.every((pool) => pool.status === 'completed'),
  };
}

/** The rounds service's double: it answers `answer` to every ask. */
export const poolRoundsOf = (answer: RankingAfter) => ({
  rankingAfter: vi.fn((_tournamentId: string, _round: unknown) => Promise.resolve(answer)),
});
