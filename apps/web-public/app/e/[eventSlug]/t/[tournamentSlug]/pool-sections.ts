/**
 * Group pools into start-time sections for the public Pool List. Pools that
 * share an exact start instant (`startAt`) render under one section header
 * (DAY · TIME). Pools with no scheduled start collect in a trailing section
 * (`startAt: null`, shown as "Not scheduled"). Pure + dependency-free so it
 * unit-tests cleanly. End times are intentionally ignored — grouping is by
 * start only.
 */

export interface PoolSection<P> {
  startAt: string | null;
  pools: P[];
}

export function groupPoolsByStart<P extends { startAt: string | null }>(
  pools: P[],
): PoolSection<P>[] {
  const byStart = new Map<string, P[]>();
  const unscheduled: P[] = [];

  for (const pool of pools) {
    if (pool.startAt === null) {
      unscheduled.push(pool);
      continue;
    }
    const list = byStart.get(pool.startAt) ?? [];
    list.push(pool);
    byStart.set(pool.startAt, list);
  }

  const sections: PoolSection<P>[] = Array.from(byStart.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([startAt, sectionPools]) => ({ startAt, pools: sectionPools }));

  if (unscheduled.length > 0) {
    sections.push({ startAt: null, pools: unscheduled });
  }

  return sections;
}

/**
 * A Tournament's Pools by pool round, in order (S2 part 2, Task 19): one entry for a Tournament of
 * one round, so its page is drawn as before. A Pool that names no round reads as round 1.
 */
export function poolsByRound<P extends { round?: number }>(
  pools: P[],
): Array<{ round: number; pools: P[] }> {
  const rounds = new Map<number, P[]>();
  for (const pool of pools) {
    const round = pool.round ?? 1;
    rounds.set(round, [...(rounds.get(round) ?? []), pool]);
  }
  return [...rounds].sort(([a], [b]) => a - b).map(([round, list]) => ({ round, pools: list }));
}

/** The round whose title goes above the Pool at `index`: the first of its round, in a list of several. */
export function roundTitleAt(
  pools: ReadonlyArray<{ round?: number }>,
  index: number,
): number | null {
  const round = pools[index]?.round ?? 1;
  const several = pools.some((pool) => (pool.round ?? 1) !== (pools[0]?.round ?? 1));
  if (!several) return null;
  return index === 0 || (pools[index - 1]?.round ?? 1) !== round ? round : null;
}
