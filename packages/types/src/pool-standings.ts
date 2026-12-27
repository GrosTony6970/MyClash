/**
 * The standings rows and the Pool seats the API sends, as every app reads them.
 *
 * The API declares these as the `rows` of its pool-standings and Swiss-standings answers, so a
 * field renamed on the producer is a compile error in web-admin, web-public and web-staff. Types
 * only: a type-only import of the engine's row emits nothing, and nothing here ships to a page. It
 * lives in its own subpath (`@myclash/types/pool-standings`) and not in the root barrel, which
 * ships to every page of every app.
 *
 * `entrantId` is the key of the entrant a row is for: its side key (`sideKey`), a Registration id
 * in an individual Tournament, a team id in a team Tournament's Pools. Swiss has no team path.
 */
import type { StandingsRow } from '@myclash/rules/results';
import type { TeamOutStatus } from './team-out';
import type { PoolTier } from './tournament-format';

/** What every standings row carries, pool or Swiss. */
export type StandingsWireRow = StandingsRow;

/**
 * One row of the pool-standings answer, with its side as `sideLabel` gives it (the API's one
 * owner of what a side is called): the data of a team's chip. A Fighter has no colour and no logo.
 */
export interface PoolStandingsRow extends StandingsWireRow {
  kind: 'individual' | 'team';
  /** One of the colour names of `TOURNAMENT_COLORS`, or none. */
  colour: string | null;
  logoUrl: string | null;
  /**
   * A team's out status (ruling 1348): its standings row shows the word. Always null on a
   * Fighter's row: the standings never read a Fighter's status.
   */
  outStatus: TeamOutStatus | null;
}

/**
 * The lines under who goes on, in the standings of a pool round that has a cut after it (S2 part 2,
 * Task 17; part 3, Task 11; spec "The cut line"): one per part of who goes where that leaves
 * someone out (`stepField`). Overall: under the row of `lastRank`, a rank of the table shown. By
 * Pool place: in each Pool of the line's level under place `whole`, and place `shared` marked
 * "some of these go on". `final`: the round is over. The answer's `cut` is null with one round,
 * for the last round, and when everyone goes on; a table of every round by Pool gets the lines of
 * the round a reader is shown.
 */
export interface StandingsCut {
  /** The round the lines are for: a table of every round by Pool draws them in that round's Pools. */
  round: number;
  final: boolean;
  lines: StandingsCutLine[];
}

export interface StandingsCutLine {
  /** Where those above it go: the next round ('next', no levels in it), or one of its levels. */
  into: PoolTier | 'next';
  /** The Fighters the line splits: all of the round, or one level's. */
  from: PoolTier | 'all';
  /** Null: no single line in the table shown (its Fighters are not the top of one block). */
  lastRank: number | null;
  /** Only for a line that reads whole Pools by Pool place, nobody taken before it. */
  poolPlaces: { whole: number; shared: number | null } | null;
}

/**
 * One entrant of a Pool, a Fighter or a team (0282, ADR-022), as every seat the API sends names
 * it. The API declares these as its producers' return types, so a field renamed there is a compile
 * error in the screens that read it.
 */
export interface SideSeat {
  /** The side key (`sideKey`): the Registration id or the team id. Never null: a seat names one. */
  sideId: string;
  kind: 'individual' | 'team';
  /** The Registration of a Fighter's seat; null for a team's, never a team id. */
  registrationId: string | null;
  /** The Fighter's club. A team has no club. */
  clubLabel: string | null;
  /** A team's colour name (`TOURNAMENT_COLORS`), or none. A Fighter has no colour. */
  colour: string | null;
  logoUrl: string | null;
}

/** One entrant as the Pools page lists it, in a Pool or waiting for one (`poolSeatOf`). */
export interface PoolSeat extends SideSeat {
  /** The side's label: the Fighter's name, or the team's. */
  name: string;
  /** The Fighter's name; null for a team, which is not a person: read `name`. */
  personName: string | null;
  /**
   * A Fighter's weighted HEMA rating, or a team's: the average of its rated Slot holders (rulings
   * 1109, 1134). Null for a team with no rated Slot holder.
   */
  hemaWeightedRating: number | null;
}

/** One seat of a Pool as the referee assignment board lists it. */
export interface AssignmentBoardMember extends SideSeat {
  /**
   * The Fighter's `global_persons.id`, the id the referee candidates carry, so rule 8 can tell a
   * Fighter from a referee. Null for a team's seat, which is not a person (its members are the
   * board's team map), and for a Fighter with no Global Person, whom rule 8 cannot see.
   */
  personId: string | null;
  /** The Fighter's name, or the team's. */
  personName: string;
}

/** One row of the Swiss-standings answer: a withdrawal keeps its row (decision 11). */
export interface SwissStandingsWireRow extends StandingsWireRow {
  withdrawn: boolean;
  withdrawnAtRound: number | null;
  /** Nothing parts it from the row above but its name, and the organiser did not say who is first. */
  levelWithAbove?: boolean;
  /** The rank before any answer of the organiser, one for all those level. */
  levelRank?: number;
}
