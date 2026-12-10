/**
 * A team out of its Tournament (team Tournaments slice 8; rulings 1337, 1338, 1341; Call 98): the
 * organiser takes it out by hand, as Withdrawn or Disqualified, and may bring it back. Stored on
 * `teams.out_status` (migration 0308): null = in. The roster read carries it (`TeamRoster`), so
 * every screen that lists a team gets it with no new read.
 *
 * The one reader of the stored value as a status (`teamOutStatusOf`): every code that reads the
 * word reads it here. A query that asks only "in or out" filters `out_status is null` in SQL;
 * 0308's check makes the two agree. A subpath, not the root barrel; it imports nothing.
 */

/** The two words of ruling 1341. 0308's check `teams_out_status_known` holds the same list. */
export const TEAM_OUT_STATUSES = ['withdrawn', 'disqualified'] as const;

export type TeamOutStatus = (typeof TEAM_OUT_STATUSES)[number];

/** The status a stored or sent value holds, never throwing: anything but the two words is null. */
export function teamOutStatusOf(raw: unknown): TeamOutStatus | null {
  return TEAM_OUT_STATUSES.find((status) => status === raw) ?? null;
}

/**
 * The answer of a take-out or a bring-back: the team's status after it, and what this press's
 * follow did. Both counts can be non-zero on either press (Race 1, and out opponents).
 */
export interface TeamOutAnswer {
  outStatus: TeamOutStatus | null;
  /** The Pool Matches it forfeited: the team's own, and an out opponent's on a Match put back. */
  forfeited: number;
  /** The status forfeit records it voided; a Match fought or in play since is not given back. */
  broughtBack: number;
}
