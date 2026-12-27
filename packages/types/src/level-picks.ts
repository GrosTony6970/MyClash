/**
 * Who comes first among entrants exactly level (operator, 2026-12-25 and 2026-12-27): the organiser
 * says it, never the alphabet. A pick is their answer, stored: some level entrants in groups, best
 * group first. `seats`: these take the places left in the bracket, those do not. `places`: an order,
 * one entrant a group, or everybody in one group, who share the place.
 *
 * A pick speaks for every run of level entrants inside it. A result corrected since makes another run,
 * with somebody the pick does not name: nobody answered for that one, so MyClash asks again.
 */

export interface LevelPick {
  kind: 'seats' | 'places';
  groups: ReadonlyArray<readonly string[]>;
}

/** Some of a run, in the picked order: alone, sharing the place, or still level with no answer. */
export interface PickedPart {
  entrantIds: string[];
  shared: boolean;
}

/** `run`: entrants all level with each other. `picks`: newest first. */
export function pickedParts(run: readonly string[], picks: readonly LevelPick[]): PickedPart[] {
  if (run.length < 2) return run.length === 0 ? [] : [{ entrantIds: [...run], shared: false }];
  for (const { kind, groups } of picks) {
    const named = new Set(groups.flat());
    if (!run.every((id) => named.has(id))) continue;
    const parts = groups
      .map((group) => run.filter((id) => group.includes(id)))
      .filter((part) => part.length > 0);
    // Each part is smaller than the run, so this ends.
    if (parts.length > 1) return parts.flatMap((part) => pickedParts(part, picks));
    if (kind === 'places') return [{ entrantIds: [...run], shared: true }];
    // A pick of seats that leaves them together said nothing about them: an older one may.
  }
  return [{ entrantIds: [...run], shared: false }];
}

interface LevelRow {
  entrantId: string;
  rank: number;
  levelWithAbove: boolean;
}

/** A ranked table's rows, each with whether nothing parts it from the one above but its name. */
export function withLevels<R extends { decidingTiebreak?: unknown }>(
  rows: readonly R[],
): Array<R & { levelWithAbove: boolean }> {
  return rows.map((row, i) => ({ ...row, levelWithAbove: i > 0 && row.decidingTiebreak === null }));
}

/** Each run of `rows` whose entrants are level, one row to the next; a row alone is a run of one. */
export function levelRuns<R extends { levelWithAbove: boolean }>(rows: readonly R[]): R[][] {
  const runs: R[][] = [];
  for (const row of rows) {
    if (row.levelWithAbove && runs.length > 0) runs.at(-1)!.push(row);
    else runs.push([row]);
  }
  return runs;
}

/**
 * The rows with each run in its picked order, the ranks where they were. Who shares a place, or waits
 * for an answer, is still `levelWithAbove`. `levelRank` is the rank before any answer, one for the
 * whole run: the final places are found from it, so an answer can be given again.
 */
export function withPicks<R extends LevelRow>(
  rows: readonly R[],
  picks: readonly LevelPick[],
): Array<R & { levelRank: number }> {
  return levelRuns(rows).flatMap((run) => {
    const byId = new Map(run.map((row) => [row.entrantId, row]));
    const levelRank = run[0]!.rank;
    return pickedParts([...byId.keys()], picks)
      .flatMap(({ entrantIds }) =>
        entrantIds.map((id, i) => ({ ...byId.get(id)!, levelWithAbove: i > 0 })),
      )
      .map((row, i) => ({ ...row, rank: run[i]!.rank, levelRank }));
  });
}
