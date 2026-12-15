import type { AssignmentBoardPool } from '../../referees/_components/useAssignmentBoard';

/**
 * The Pools a Tournament's referee tab staffs: those of the pool round the page shows (S2 part 2,
 * Task 16). A Pool that names no round reads as round 1; Swiss and bracket units are staffed
 * elsewhere.
 */
export function poolsOfRound(
  pools: readonly AssignmentBoardPool[],
  tournamentId: string,
  round: number,
): AssignmentBoardPool[] {
  return pools.filter(
    (p) =>
      p.tournamentId === tournamentId &&
      (p.kind ?? 'pool') === 'pool' &&
      (p.poolRound ?? 1) === round,
  );
}
