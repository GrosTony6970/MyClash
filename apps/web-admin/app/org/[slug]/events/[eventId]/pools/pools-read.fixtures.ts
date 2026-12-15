/**
 * The answer of `GET /tournaments/:id/pools` for a Tournament of one pool round (0313): round 1's
 * phase, or none, and each Pool in round 1. For the page tests.
 */
export const poolsRead = <P extends object>(phaseId: string | null, pools: readonly P[] = []) => ({
  rounds: phaseId ? [{ round: 1, phaseId, drawnAt: null }] : [],
  pools: pools.map((pool) => ({ ...pool, round: 1 })),
});
