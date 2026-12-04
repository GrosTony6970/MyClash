/**
 * "Who scored" for a team bout, as the public reads it (`GET matches/:id/team-scorers`; slice 4
 * plan, call 15, ruling 1299). Types only, on a subpath: it ships to no page through the package
 * root.
 *
 * Nothing here names a Person or a member's row of the team: a row is keyed on the wire by its
 * number or by its place in the list, never by an id (call 18).
 */

/** What one row scored and took in one round of the bout. */
export interface ScorerRound {
  round: number;
  /** What the row's own team gained on the Exchanges while it was on the piste. */
  scored: number;
  /** What the other team gained on those Exchanges. */
  taken: number;
}

/**
 * One person who was on the piste for the team (rulings 1180, 1282: a Reserve on a number and the
 * member who held it first are two rows), one number with no named member ("Fighter 3"), or the
 * hits with no Fighter recorded (rulings 1183, 1188: `name` and `position` both null).
 */
export interface TeamScorerRow {
  /** The member's name; null for a number with no name, a removed member, and no Fighter recorded. */
  name: string | null;
  /** The first number the person took in the bout; null for no Fighter recorded. */
  position: number | null;
  /** The member was force-deleted: the row stays, the name goes (ruling 1181). */
  removed: boolean;
  /** One entry per round of the bout, in order. */
  byRound: ScorerRound[];
  /** The totals over every round. */
  scored: number;
  taken: number;
}

/**
 * The best scorer among the named persons, over the totals: one or two names, or the count when
 * three or more share the best total. Absent (null) when the best total is 0.
 */
export type TopScorer = { scored: number; names: string[] } | { scored: number; tied: number };

/** One team's table. */
export interface TeamScorers {
  rows: TeamScorerRow[];
  /** What the cards added to the team's board, per round (ruling 1249): in no person's row. */
  fromCards: Array<{ round: number; points: number }>;
  top: TopScorer | null;
}

/** One round's board, as shown; `zeroed` when the doubles limit wiped it. */
export interface BoutRoundBoard {
  round: number;
  red: number;
  blue: number;
  zeroed: boolean;
}

/** The answer of `GET matches/:id/team-scorers`. A team with no names has no table (ruling 723). */
export interface BoutScorers {
  rounds: BoutRoundBoard[];
  roundsWon: { red: number; blue: number };
  red: TeamScorers | null;
  blue: TeamScorers | null;
}
