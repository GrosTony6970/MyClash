import type { StandingsCut } from '@myclash/types/pool-standings';

/**
 * Where a standings table draws its cut line (S2 part 2, Task 17; spec "The cut line"): the ONE
 * reading for the organiser's and the public tables. Overall: under the last row of `lastRank`. A
 * Pool, when the cut is by Pool place: under place `whole`, and the rows of place `shared` marked
 * "some of these go on". None when the table is not in its own order (the reader sorted or
 * filtered it), for a Pool of another round than the line's, and when the cut gives none.
 */
export interface CutMarks {
  /** The rank the line goes under; 0 puts it above the first row. */
  under: number;
  /** The place shared between Pools, its rows marked; null when none is. */
  shared: number | null;
  final: boolean;
}

export function cutMarks(
  cut: StandingsCut | null | undefined,
  table: { scope: 'overall' } | { scope: 'pool'; round: number },
  ownOrder: boolean,
): CutMarks | null {
  if (!cut || !ownOrder) return null;
  if (table.scope === 'overall') {
    return cut.lastRank === null ? null : { under: cut.lastRank, shared: null, final: cut.final };
  }
  if (!cut.poolPlaces || table.round !== cut.round) return null;
  return { under: cut.poolPlaces.whole, shared: cut.poolPlaces.shared, final: cut.final };
}

/** The index of the row the line goes under; -1: above the first row. Rows best first. */
export function lineIndex(rows: ReadonlyArray<{ rank: number }>, marks: CutMarks): number {
  let at = -1;
  rows.forEach((row, index) => {
    if (row.rank <= marks.under) at = index;
  });
  return at;
}
