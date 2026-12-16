import type { StandingsCut } from '@myclash/types/pool-standings';
import type { PoolTier } from '@myclash/types/tournament-format';

/**
 * Where a standings table draws its cut lines (S2 part 2, Task 17; part 3, Task 11; spec "The cut
 * line"): the ONE reading for the organiser's and the public tables. Overall: under the last row of
 * each line's `lastRank`. A Pool: under place `whole` of each line that reads its Pools (by Pool
 * place, its level's), the rows of place `shared` marked "some of these go on". None when the
 * table is not in its own order (the reader sorted or filtered it), for a Pool of another round
 * than the lines', and when the cut gives none.
 */
export interface CutMarks {
  /** The rank the line goes under; 0 puts it above the first row. */
  under: number;
  /** The place shared between Pools, its rows marked; null when none is. */
  shared: number | null;
  final: boolean;
  /** Where those above the line go: the next round, or one of its levels. */
  into: StandingsCut['lines'][number]['into'];
}

export function cutMarks(
  cut: StandingsCut | null | undefined,
  table: { scope: 'overall' } | { scope: 'pool'; round: number; tier?: PoolTier | null },
  ownOrder: boolean,
): CutMarks[] {
  if (!cut || !ownOrder) return [];
  if (table.scope === 'overall') {
    return cut.lines.flatMap((line) =>
      line.lastRank === null
        ? []
        : [{ under: line.lastRank, shared: null, final: cut.final, into: line.into }],
    );
  }
  if (table.round !== cut.round) return [];
  return cut.lines.flatMap((line) => {
    const ofThisPool = line.from === 'all' || line.from === (table.tier ?? null);
    if (!line.poolPlaces || !ofThisPool) return [];
    const { whole, shared } = line.poolPlaces;
    return [{ under: whole, shared, final: cut.final, into: line.into }];
  });
}

/** The index of the row the line goes under; -1: above the first row. Rows best first. */
export function lineIndex(rows: ReadonlyArray<{ rank: number }>, marks: CutMarks): number {
  let at = -1;
  rows.forEach((row, index) => {
    if (row.rank <= marks.under) at = index;
  });
  return at;
}

/** The lines after each row index (-1: above the first row), in the lines' order. */
export function linesAt(
  rows: ReadonlyArray<{ rank: number }>,
  marks: readonly CutMarks[],
): Map<number, CutMarks[]> {
  const at = new Map<number, CutMarks[]>();
  for (const mark of marks) {
    const index = lineIndex(rows, mark);
    at.set(index, [...(at.get(index) ?? []), mark]);
  }
  return at;
}

/** The words of a line, by where those above it go; the round they go to is the caller's value. */
export function cutLineLabelKey(into: CutMarks['into']): string {
  if (into === 'upper') return 'common.standingsCut.toUpper';
  if (into === 'lower') return 'common.standingsCut.toLower';
  return 'common.standingsCut.goOn';
}
