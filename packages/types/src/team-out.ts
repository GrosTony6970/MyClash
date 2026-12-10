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
 * The answer of a take-out or a bring-back: the team's status after it, and how many of its Pool
 * Matches were forfeited (take-out) or given back (bring-back).
 */
export interface TeamOutAnswer {
  outStatus: TeamOutStatus | null;
  forfeited: number;
  broughtBack: number;
}
