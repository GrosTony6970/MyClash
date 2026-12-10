/**
 * A team out of its Tournament (team Tournaments slice 8; rulings 1337, 1338, 1341; Call 98): the
 * organiser takes it out by hand, as Withdrawn or Disqualified, and may bring it back. Stored on
 * `teams.out_status` (migration 0308): null = in. The roster read carries it (`TeamRoster`), so
 * every screen that lists a team gets it with no new read.
 *
 * The one reader of the stored value. A subpath, not the root barrel; it imports nothing.
 */

/** The two words of ruling 1341. 0308's check `teams_out_status_known` holds the same list. */
export const TEAM_OUT_STATUSES = ['withdrawn', 'disqualified'] as const;

export type TeamOutStatus = (typeof TEAM_OUT_STATUSES)[number];

/** The status a stored or sent value holds, never throwing: anything but the two words is null. */
export function teamOutStatusOf(raw: unknown): TeamOutStatus | null {
  return TEAM_OUT_STATUSES.find((status) => status === raw) ?? null;
}

/**
 * Who gives a bracket seat away (ruling 1364, "Skip only if replaced"; Call 90), row by row: true
 * where the row is replaced. A movable row is an out entrant the fill may replace. With `k` the rows
 * not movable, the best `seatCount − k` movable rows by rank keep their place (ties in input order)
 * and every other movable row is replaced: an out entrant gives its seat only when an entrant still
 * in can take it, so no seat is left empty by one. Fighters and teams alike.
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

/**
 * The answer of a take-out or a bring-back: the team's status after it, and how many of its Pool
 * Matches were forfeited (take-out) or given back (bring-back).
 */
export interface TeamOutAnswer {
  outStatus: TeamOutStatus | null;
  forfeited: number;
  broughtBack: number;
}
