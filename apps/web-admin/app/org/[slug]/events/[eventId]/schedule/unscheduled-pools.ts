import type { ScheduleMatch, UnscheduledPool } from './schedule-types';

/**
 * The Pools whose bouts are not all placed, one block each in the schedule's left panel: by
 * Tournament, then the Pool's number, "Pool 2" before "Pool 10" (a plain text sort put Pool 10
 * first). The Pools are numbered on across the pool rounds (S2 part 2: round 2 starts at Pool 5
 * after Pools 1 to 4), so the number orders the rounds too. A bout of before the rounds reads as
 * round 1; the round names a later round's block.
 */
export function unscheduledPoolsOf(unscheduled: readonly ScheduleMatch[]): UnscheduledPool[] {
  const byPool = new Map<string, UnscheduledPool>();
  for (const m of unscheduled) {
    if (!m.poolId || !m.poolName) continue;
    const existing = byPool.get(m.poolId);
    if (existing) existing.matchIds.push(m.id);
    else {
      byPool.set(m.poolId, {
        poolId: m.poolId,
        poolName: m.poolName,
        poolRound: m.poolRound ?? 1,
        poolTier: m.poolTier ?? null,
        tournamentName: m.tournamentName,
        matchIds: [m.id],
      });
    }
  }
  return [...byPool.values()].sort(
    (a, b) =>
      (a.tournamentName ?? '').localeCompare(b.tournamentName ?? '') ||
      a.poolName.localeCompare(b.poolName, undefined, { numeric: true }),
  );
}
