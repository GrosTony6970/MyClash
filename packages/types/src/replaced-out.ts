/**
 * Who gives a bracket seat away (ruling 1364, "Skip only if replaced"; Call 90), row by row: true
 * where the row is replaced. A movable row is an out entrant the fill may replace. With `k` the rows
 * not movable, the best `seatCount − k` movable rows by rank keep their place (ties in input order)
 * and every other movable row is replaced: an out entrant gives its seat only when an entrant still
 * in can take it, so no seat is left empty by one. Fighters and teams alike.
 *
 * API only: the bracket seeding (`apps/api/src/modules/phases/out-entrants.ts`) is its one caller.
 * A subpath of its own, so the screens that import `@myclash/types/team-out` for the badge do not ship it
 * (closing review D11 M2). It imports nothing.
 */
export function replacedOut(
  rows: readonly { rank: number; movable: boolean }[],
  seatCount: number,
): boolean[] {
  const notMovable = rows.filter((row) => !row.movable).length;
  // `sort` is stable: movable rows tied on a rank keep their input order.
  const kept = new Set(
    rows
      .map((row, index) => ({ row, index }))
      .filter(({ row }) => row.movable)
      .sort((a, b) => a.row.rank - b.row.rank)
      .slice(0, Math.max(0, seatCount - notMovable))
      .map(({ index }) => index),
  );
  return rows.map((row, index) => row.movable && !kept.has(index));
}
