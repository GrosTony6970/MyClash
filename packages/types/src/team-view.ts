/**
 * A team of a team Tournament as the API answers it (`GET tournaments/:id/teams`, and the members
 * write `PUT tournaments/:id/teams/:teamId/members`). Types, the comparison of two rosters, and Team draw's
 * one bound, on a subpath: it ships to no page through the package root.
 *
 * A member is a named Person of the Event: on a numbered Slot (`position`), or a Reserve (no
 * position). A Slot with nobody on it has no member (docs/HIERARCHY.md, Team).
 */
import type { TeamOutStatus } from './team-out';
import type { TeamComposition } from './team-rules';

/** One named member of a team. */
export interface TeamMemberWire {
  /** The Person of the Event. An id, never shown on a screen. */
  personId: string;
  name: string;
  /** The Slot number, from 1; null for a Reserve. */
  position: number | null;
  captain: boolean;
  /** Whether the Person has a Global Person, so referee rule 8 can see them (ADR-016). */
  checked: boolean;
}

export interface TeamWire {
  id: string;
  tournamentId: string;
  name: string;
  slug: string;
  /** The number of Slots. */
  size: number;
  seed: number | null;
  color: string | null;
  logoUrl: string | null;
  /** The Slot holders by Slot number, then the Reserves. */
  members: TeamMemberWire[];
  /**
   * Whether referee rule 8 cannot see every Fighter of the team: a Slot with no name, or a member
   * with no Global Person.
   */
  unchecked: boolean;
  /**
   * The team judged against its Tournament's team rules (slice 7a); null when the Tournament holds
   * no rule (Call 17): the screens then show nothing new.
   */
  composition: TeamComposition | null;
  /** Null while the team is in; else the organiser's word for it out (ruling 1341). */
  outStatus: TeamOutStatus | null;
}

/** A team's size and members as somebody read them: what a write sends as `expected` (ruling 1080). */
export interface RosterAsRead {
  size: number;
  members: readonly Pick<TeamMemberWire, 'personId' | 'position' | 'captain'>[];
}

/** Who holds which Slot, who is a Reserve and who is Captain, as a set: the wire's order says nothing. */
const rosterKey = ({ members }: RosterAsRead) =>
  [...new Set(members.map((m) => `${m.position ?? 'reserve'}:${m.personId}:${m.captain}`))]
    .sort()
    .join('|');

/**
 * Whether two readings of a team hold the same size and the same roster: whether a save must send its
 * members (the web), and whether the team accepted is the one shown (the API). A roster save is
 * compared by the database, under its lock (`team_roster_is`, 0342), by the same rule.
 */
export const isSameRoster = (a: RosterAsRead, b: RosterAsRead): boolean =>
  a.size === b.size && rosterKey(a) === rosterKey(b);

/**
 * The members write's answer: the team as read after the save, and whether HEMA Ratings could not
 * be read for the members it named (slice 7a, Call 33). Then those members have no rating taken,
 * and "Refresh ratings" takes them later.
 */
export type TeamMembersAnswer = TeamWire & { ratingsNotRead: boolean };

/**
 * "Refresh ratings"' answer (`POST tournaments/:id/teams/refresh-ratings`, slice 7a, Call 7): how
 * many ratings were written, and the teams accepted before and after whose numbers moved (C5). A
 * team whose acceptance the refresh cancelled (Call 34) is not in that list: the Teams list shows
 * it "Breaks a rule" again.
 */
export interface TeamRatingsRefreshAnswer {
  /** The rows the database wrote: a member who left her team since the read gets none (Call 37). */
  members: number;
  /** Team names. */
  acceptedMoved: string[];
}

/** A Person Team draw may deal (`GET tournaments/:id/teams/draw-candidates`, slice 5). */
export interface DrawCandidate {
  /** The Person of the Event. An id, never shown on a screen. */
  personId: string;
  name: string;
  clubLabel: string | null;
  /** Her rating in the list's weapon today; null when unrated or not read. */
  rating: number | null;
}

/**
 * The Persons of the Event on no team of the Tournament, rated in `weapon` (the one asked, else
 * the Tournament's): the rated from high to low, then the rest by name. `weapon` null (none, or a
 * name the catalog does not hold) or `ratingsRead` false (the snapshot could not be read): every
 * rating is null and the list is in name order.
 */
export interface DrawCandidates {
  /** The team size of the Tournament: the draw deals teams of it. Null: none set, no draw. */
  size: number | null;
  weapon: string | null;
  ratingsRead: boolean;
  people: DrawCandidate[];
}

/**
 * The most Persons one Team draw takes (the API's body cap): the dialog says so before "Draw" when
 * more are ticked. Its list holds every Person of the Event, not only the Tournament's.
 */
export const TEAM_DRAW_MAX_PEOPLE = 200;

/**
 * Team draw's answer: the new teams, in deal order, and the Persons left over, in order.
 * `ratingsNotRead`: under a rating rule, HEMA Ratings could not be read, so the members with an
 * id have no rating taken (as a roster save's `ratingsNotRead`, Call 33).
 */
export interface TeamDrawAnswer {
  teamIds: string[];
  leftOver: string[];
  ratingsNotRead: boolean;
}

/**
 * One named member of a team, as referee rule 8 reads the schedule board's input
 * (`GET events/:eventId/referee-match-assignments`, `teamMembers`). A member with no Global Person
 * is not in the list: two of them would be one person.
 */
export interface TeamMemberPerson {
  teamId: string;
  /** `global_persons.id` — the id space the referee duties are in. */
  personId: string;
  personName: string;
}

/** One Person of the Event on a side, as the schedule board's person check reads her. */
export interface SidePerson {
  /** `persons.id` — the Person of the Event, never her Global Person: never empty. */
  personId: string;
  personName: string;
}

/**
 * One side of the Event's Matches and who fights for it (`referee-match-assignments`, `sides`):
 * a Registration's Fighter, or a team's Slot holders and Reserves (ruling 1106). Every side is
 * listed, a team with nobody named too (no people), so the board can tell a side it has not heard
 * of from a side with nobody on it. An empty Slot names nobody.
 */
export interface SidePeople {
  /** The side key (`sideKey`): the Registration's id or the team's id. */
  sideId: string;
  people: SidePerson[];
}
