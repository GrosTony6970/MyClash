/**
 * A team of a team Tournament as the API answers it (`GET tournaments/:id/teams`, and the members
 * write `PUT tournaments/:id/teams/:teamId/members`). Types only, on a subpath: it ships to no page
 * through the package root.
 *
 * A member is a named Person of the Event: on a numbered Slot (`position`), or a Reserve (no
 * position). A Slot with nobody on it has no member (docs/HIERARCHY.md, Team).
 */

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
